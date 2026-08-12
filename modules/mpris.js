import St from 'gi://St';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';

const MprisIface = '<node> \
<interface name="org.mpris.MediaPlayer2.Player"> \
<property name="PlaybackStatus" type="s" access="read"/> \
<property name="Metadata" type="a{sv}" access="read"/> \
<method name="PlayPause"/> \
<method name="Next"/> \
<method name="Previous"/> \
</interface> \
</node>';

const MprisProxy = Gio.DBusProxy.makeProxyWrapper(MprisIface);

function dictGet(dict, key) {
    if (dict === null || dict === undefined) return null;
    if (typeof dict.lookup_value === 'function')
        return dict.lookup_value(key, null);
    return dict[key] ?? null;
}

function toStr(val) {
    if (val === null || val === undefined) return null;
    if (typeof val.get_string === 'function') return val.get_string()[0];
    return String(val);
}

function unpackNames(value) {
    if (value !== null && typeof value === 'object' && typeof value.unpack === 'function')
        value = value.unpack();
    if (typeof value === 'string') return [value];
    if (Array.isArray(value)) return value.flatMap(unpackNames);
    return [];
}

function toStrArray(val) {
    if (val === null || val === undefined) return null;
    if (typeof val.get_strv === 'function') return val.get_strv();
    if (Array.isArray(val)) return val;
    return null;
}

export class MprisModule {
    constructor(island) {
        this._island = island;
        this._proxy = null;
        this._proxyName = null;
        this._watchedNames = new Set();
        this._nameOwnerChangedId = 0;
        this._nameWatchIds = [];
        this._loadingCoverUrl = null;
        this._desiredCoverUrl = null;
    }

    enable() {
        this._buildCompactUI();
        this._buildExpandedUI();
        this._discoverPlayers();
    }

    disable() {
        if (this._nameOwnerChangedId) {
            Gio.DBus.session.signal_unsubscribe(this._nameOwnerChangedId);
            this._nameOwnerChangedId = 0;
        }
        if (this._nameWatchIds) {
            for (const id of this._nameWatchIds)
                Gio.DBus.session.unwatch_name(id);
            this._nameWatchIds = [];
        }
        this._watchedNames.clear();
        if (this._proxy && this._proxySignals)
            this._proxySignals.forEach(s => this._proxy.disconnectSignal(s));
        this._proxySignals = null;
        this._proxy = null;
        this._proxyName = null;
        this._cleanupCoverCache();
        this._island._setSlotOccupied('mpris', false);
        if (this._compactBox) this._compactBox.destroy();
        this._compactBox = null;
        if (this._expandedBox) this._expandedBox.destroy();
        this._expandedBox = null;
    }

    _buildCompactUI() {
        this._compactBox = new St.BoxLayout({
            style_class: 'dynamic-island-mpris-compact',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._compactIcon = new St.Icon({
            icon_name: 'audio-x-generic-symbolic',
            icon_size: 16,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._compactTitle = new St.Label({
            text: '',
            y_align: Clutter.ActorAlign.CENTER,
        });
        if (this._compactTitle.clutter_text)
            this._compactTitle.clutter_text.ellipsize = Pango.EllipsizeMode.END;

        this._compactBox.add_child(this._compactIcon);
        this._compactBox.add_child(this._compactTitle);
        this._island.addCompactChild(this._compactBox);
        this._compactBox.hide();
    }

    _buildExpandedUI() {
        this._expandedBox = new St.BoxLayout({
            style_class: 'dynamic-island-mpris-expanded',
            vertical: true,
            x_expand: true,
            y_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
            visible: false,
        });
        this._expandedBox._moduleId = 'mpris';

        // Верхняя строка: обложка + информация + контролы
        const topRow = new St.BoxLayout({
            vertical: false,
            x_expand: true,
            y_expand: true,
            spacing: 14,
        });

        this._coverArt = new St.Icon({ icon_size: 86, style_class: 'dynamic-island-cover-art' });
        this._infoBox = new St.BoxLayout({ vertical: true, x_expand: true, y_align: Clutter.ActorAlign.CENTER });
        
        this._titleLabel = new St.Label({
            style_class: 'dynamic-island-track-title',
            text: 'No media',
            x_expand: true,
        });
        this._artistLabel = new St.Label({
            style_class: 'dynamic-island-track-artist',
            text: '',
            x_expand: true,
        });
        if (this._titleLabel.clutter_text)
            this._titleLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        if (this._artistLabel.clutter_text)
            this._artistLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;

        this._infoBox.add_child(this._titleLabel);
        this._infoBox.add_child(this._artistLabel);

        this._controlsBox = new St.BoxLayout({ style_class: 'dynamic-island-controls', x_align: Clutter.ActorAlign.END, y_align: Clutter.ActorAlign.CENTER });
        this._prevBtn = this._createButton('media-skip-backward-symbolic', () => this._proxy?.PreviousRemote());
        this._playBtn = this._createButton('media-playback-start-symbolic', () => this._proxy?.PlayPauseRemote());
        this._nextBtn = this._createButton('media-skip-forward-symbolic', () => this._proxy?.NextRemote());

        this._controlsBox.add_child(this._prevBtn);
        this._controlsBox.add_child(this._playBtn);
        this._controlsBox.add_child(this._nextBtn);

        topRow.add_child(this._coverArt);
        topRow.add_child(this._infoBox);
        topRow.add_child(this._controlsBox);

        // Прогресс-бар и временные метки
        this._progressContainer = new St.BoxLayout({
            style_class: 'dynamic-island-progress-container',
            x_expand: true,
        });
        
        this._progressBar = new St.BoxLayout({
            style_class: 'dynamic-island-progress-bar',
            x_expand: true,
        });
        
        this._progressFill = new St.BoxLayout({
            style_class: 'dynamic-island-progress-fill',
            width: 0,
        });
        
        this._timeLabels = new St.BoxLayout({
            style_class: 'dynamic-island-time-labels',
            x_expand: true,
        });
        
        this._currentTimeLabel = new St.Label({ text: '0:00' });
        this._durationLabel = new St.Label({ text: '0:00' });
        
        this._timeLabels.add_child(this._currentTimeLabel);
        this._timeLabels.add_child(new St.Label({ text: ' • ', x_expand: true, x_align: Clutter.ActorAlign.CENTER }));
        this._timeLabels.add_child(this._durationLabel);
        
        this._progressBar.add_child(this._progressFill);
        this._progressContainer.add_child(this._progressBar);
        this._progressContainer.add_child(this._timeLabels);

        this._expandedBox.add_child(topRow);
        this._expandedBox.add_child(this._progressContainer);

        this._island.addExpandedChild(this._expandedBox);
        
        this._currentPosition = 0;
        this._duration = 0;
        this._updateProgressId = 0;
    }

    _createButton(iconName, callback) {
        const btn = new St.Button({ style_class: 'dynamic-island-button' });
        btn.child = new St.Icon({ icon_name: iconName, icon_size: 24 });
        btn.connect('clicked', callback);
        btn.connect('button-press-event', () => Clutter.EVENT_STOP);
        return btn;
    }

    _isMprisName(name) {
        return name.startsWith('org.mpris.MediaPlayer2.') &&
            name !== 'org.mpris.MediaPlayer2.remote';
    }

    _discoverPlayers() {
        this._nameOwnerChangedId = Gio.DBus.session.signal_subscribe(
            'org.freedesktop.DBus', 'org.freedesktop.DBus', 'NameOwnerChanged',
            null, null, Gio.DBusSignalFlags.NONE,
            (conn, sender, path, iface, signal, params) => {
                const unpacked = Array.isArray(params) ? params : params.deep_unpack();
                const [name, oldOwner, newOwner] = unpacked;
                if (!this._isMprisName(name)) return;
                if (newOwner && !this._proxy)
                    this._onPlayerAppeared(conn, name, newOwner);
                else if (!newOwner && this._proxyName === name)
                    this._onPlayerVanished();
            });

        Gio.DBus.session.call(
            'org.freedesktop.DBus', '/org/freedesktop/DBus',
            'org.freedesktop.DBus', 'ListNames', null, null,
            Gio.DBusCallFlags.NONE, -1, null,
            (conn, result) => {
                try {
                    const reply = conn.call_finish(result);
                    const variant = Array.isArray(reply) ? reply[0] : reply;
                    const names = unpackNames(variant);
                    for (const name of names) {
                        if (this._isMprisName(name))
                            this._watchPlayer(name);
                    }
                } catch (e) {
                    console.warn('[DynamicIsland] Failed to list MPRIS players:', e.message);
                }
            });
    }

    _watchPlayer(name) {
        if (this._watchedNames.has(name)) return;
        this._watchedNames.add(name);

        const watcherId = Gio.DBus.session.watch_name(
            name, Gio.BusNameWatcherFlags.NONE,
            (conn, resolvedName, owner) => {
                if (owner && !this._proxy)
                    this._onPlayerAppeared(conn, resolvedName, owner);
            },
            () => {
                this._watchedNames.delete(name);
                if (this._proxyName === name)
                    this._onPlayerVanished();
            });
        if (this._nameWatchIds)
            this._nameWatchIds.push(watcherId);
    }

    _onPlayerAppeared(connection, name, nameOwner) {
        if (this._proxy) return;

        this._proxyName = name;
        this._proxy = new MprisProxy(
            Gio.DBus.session, name, '/org/mpris/MediaPlayer2',
            (proxy, error) => {
                if (error) {
                    console.error('[DynamicIsland] MPRIS proxy error:', error.message);
                    this._proxy = null;
                    this._proxyName = null;
                } else {
                    this._connectProxySignals();
                }
            }
        );
    }

    _onPlayerVanished() {
        if (this._proxy) {
            if (this._proxySignals)
                this._proxySignals.forEach(s => this._proxy.disconnectSignal(s));
            this._proxySignals = null;
        }
        this._proxy = null;
        this._proxyName = null;
        this._desiredCoverUrl = null;
        if (this._compactBox) {
            this._compactBox.hide();
            this._island._setSlotOccupied('mpris', false);
        }
        if (this._expandedBox) {
            this._expandedBox._contentAvailable = false;
            this._island._onContentLost('mpris');
        }
    }

    _connectProxySignals() {
        this._proxySignals = [
            this._proxy.connectSignal('PropertiesChanged', this._update.bind(this))
        ];
        this._update();
    }

    _update() {
        if (!this._proxy) return;

        const metadata = this._proxy.Metadata;
        const title = toStr(dictGet(metadata, 'xesam:title')) || 'Unknown Track';
        const artistArr = toStrArray(dictGet(metadata, 'xesam:artist'));
        const artist = Array.isArray(artistArr) && artistArr.length > 0
            ? artistArr[0]
            : (toStr(artistArr) || 'Unknown Artist');

        this._titleLabel.text = title;
        this._artistLabel.text = artist;
        this._compactTitle.text = title;

        const status = toStr(this._proxy.PlaybackStatus);
        const isPlaying = status === 'Playing';
        this._playBtn.child.icon_name = isPlaying ? 'media-playback-pause-symbolic' : 'media-playback-start-symbolic';

        // Обновление прогресс-бара
        try {
            const positionUs = this._proxy.Position; // микросекунды
            const lengthUs = dictGet(metadata, 'mpris:length');
            
            if (positionUs !== undefined && positionUs !== null) {
                this._currentPosition = Math.floor(positionUs / 1000000); // секунды
            }
            
            if (lengthUs !== undefined && lengthUs !== null) {
                this._duration = Math.floor(lengthUs.unpack ? lengthUs.unpack() / 1000000 : lengthUs / 1000000);
            }
            
            this._updateProgress();
            
            // Запускаем обновление прогресса только если играет
            if (isPlaying && !this._updateProgressId) {
                this._updateProgressId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, this._updateProgress.bind(this));
            } else if (!isPlaying && this._updateProgressId) {
                GLib.source_remove(this._updateProgressId);
                this._updateProgressId = 0;
            }
        } catch (e) {
            console.debug('[DynamicIsland] MPRIS position update error:', e.message);
        }

        const artUrl = toStr(dictGet(metadata, 'mpris:artUrl'));
        if (artUrl) {
            if (artUrl.startsWith('file://')) {
                try {
                    const file = Gio.File.new_for_uri(artUrl);
                    this._coverArt.gicon = new Gio.FileIcon({ file: file });
                } catch (e) {
                    this._coverArt.icon_name = 'audio-x-generic-symbolic';
                }
            } else if (artUrl.startsWith('http://') || artUrl.startsWith('https://')) {
                this._loadRemoteCover(artUrl);
            } else {
                this._coverArt.icon_name = 'audio-x-generic-symbolic';
            }
        } else {
            this._coverArt.icon_name = 'audio-x-generic-symbolic';
        }

        const hasTrack = status !== 'Stopped';
        if (this._expandedBox) this._expandedBox._contentAvailable = hasTrack;
        if (hasTrack) {
            this._compactBox.show();
            this._island._setSlotOccupied('mpris', true);
        } else {
            this._compactBox.hide();
            this._island._setSlotOccupied('mpris', false);
            this._island._onContentLost('mpris');
        }
    }

    _updateProgress() {
        if (!this._progressFill || this._duration <= 0) {
            if (!this._proxy || toStr(this._proxy.PlaybackStatus) !== 'Playing')
                return;
            // Пытаемся получить позицию ещё раз
            try {
                const positionUs = this._proxy.Position;
                if (positionUs !== undefined && positionUs !== null) {
                    this._currentPosition = Math.floor(positionUs / 1000000);
                }
            } catch (e) {
                return;
            }
        }

        // Ограничиваем позицию длительностью
        const position = Math.min(this._currentPosition, this._duration);
        const progressPercent = (position / this._duration) * 100;

        // Обновляем ширину прогресс-бара
        if (this._progressFill) {
            this._progressFill.width = Math.max(0, Math.min(progressPercent, 100));
        }

        // Форматируем время
        if (this._currentTimeLabel && this._durationLabel) {
            this._currentTimeLabel.text = this._formatTime(position);
            this._durationLabel.text = this._formatTime(this._duration);
        }

        // Продолжаем обновление если играет
        return isPlaying;
    }

    _formatTime(seconds) {
        if (seconds === undefined || seconds === null || isNaN(seconds)) {
            return '0:00';
        }
        const mins = Math.floor(seconds / 60);
        const secs = Math.floor(seconds % 60);
        return `${mins}:${secs.toString().padStart(2, '0')}`;
    }

    _coverCachePath(url) {
        const dir = GLib.build_filenamev([GLib.get_tmp_dir(), 'dynamic-island-covers']);
        let hash = 0;
        for (let i = 0; i < url.length; i++)
            hash = ((hash << 5) - hash + url.charCodeAt(i)) | 0;
        return GLib.build_filenamev([dir, `cover-${Math.abs(hash)}.img`]);
    }

    _cleanupCoverCache() {
        try {
            const dir = Gio.File.new_for_path(GLib.build_filenamev([GLib.get_tmp_dir(), 'dynamic-island-covers']));
            if (!dir.query_exists(null)) return;
            const iter = dir.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
            let info;
            while ((info = iter.next_file(null))) {
                const child = dir.get_child(info.get_name());
                if (info.get_name().startsWith('cover-'))
                    child.delete(null);
            }
        } catch (e) {
            console.debug('[DynamicIsland] Cover cache cleanup failed:', e.message);
        }
    }

    _loadRemoteCover(url) {
        this._desiredCoverUrl = url;
        if (this._loadingCoverUrl === url) return;
        this._loadingCoverUrl = url;

        const cachePath = this._coverCachePath(url);
        const cacheFile = Gio.File.new_for_path(cachePath);
        if (cacheFile.query_exists(null)) {
            this._coverArt.gicon = new Gio.FileIcon({ file: cacheFile });
            this._loadingCoverUrl = null;
            return;
        }

        Gio.http_load_uri_async(url, null, (source, res) => {
            this._loadingCoverUrl = null;
            if (this._proxyName === null) return;
            if (this._desiredCoverUrl !== url) return;
            try {
                const bytes = Gio.http_load_uri_finish(source, res);
                const dir = Gio.File.new_for_path(GLib.build_filenamev([GLib.get_tmp_dir(), 'dynamic-island-covers']));
                dir.make_directory_with_parents(null);
                cacheFile.replace_contents(bytes.toArray(), null, false, Gio.FileCreateFlags.NONE, null);
                this._coverArt.gicon = new Gio.FileIcon({ file: cacheFile });
            } catch (e) {
                this._coverArt.icon_name = 'audio-x-generic-symbolic';
            }
        });
    }
}
