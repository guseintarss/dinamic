import St from 'gi://St';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Pango from 'gi://Pango';

const BUS_NAME = 'org.jarvis.Assistant';
const OBJECT_PATH = '/org/jarvis/Assistant';

// Только чтение состояния + два безопасных метода управления (Активировать
// и Пауза — то же, что пункты меню расширения Евы). Демон не трогаем.
const JarvisIface = `
<node>
  <interface name="org.jarvis.Assistant">
    <method name="Activate" />
    <method name="TogglePause" />
    <property name="State" type="s" access="read" />
    <property name="LastResponse" type="s" access="read" />
    <signal name="StateChanged"><arg type="s" name="state" /></signal>
    <signal name="ResponseReady"><arg type="s" name="text" /></signal>
  </interface>
</node>`;

const TICK_WAVE = 90;     // мс между кадрами волны
const TICK_THINK = 240;   // мс между кадрами точек

const STATE_META = {
    listening: { label: 'Слушаю', color: 'listening' },
    thinking: { label: 'Думаю', color: 'thinking' },
    speaking: { label: 'Отвечаю', color: 'speaking' },
    idle: { label: 'Ожидаю', color: 'idle' },
    paused: { label: 'На паузе', color: 'paused' },
    offline: { label: 'Демон не запущен', color: 'offline' },
};

export class JarvisModule {
    constructor(island) {
        this._island = island;
        this._watcherId = 0;
        this._proxy = null;
        this._signalIds = [];
        this._state = 'offline';
        this._lastResponse = '';
        this._responseTime = null;
        this._timers = [];
        this._tick = 0;
        this._listenStart = 0;
    }

    enable() {
        this._buildUI();
        this._watcherId = Gio.bus_watch_name(
            Gio.BusType.SESSION,
            BUS_NAME,
            Gio.BusNameWatcherFlags.NONE,
            this._onAppeared.bind(this),
            this._onVanished.bind(this)
        );
        console.debug('[DynamicIsland] JarvisModule enabled');
    }

    disable() {
        this._stopTimers();
        if (this._watcherId) {
            Gio.bus_unwatch_name(this._watcherId);
            this._watcherId = 0;
        }
        if (this._proxy) {
            this._signalIds.forEach(id => this._proxy.disconnectSignal(id));
            this._proxy = null;
            this._signalIds = [];
        }
        this._island._setSlotOccupied('jarvis', false);
        if (this._compactBox) {
            this._compactBox.destroy();
            this._compactBox = null;
        }
        if (this._expandedBox) {
            this._expandedBox.destroy();
            this._expandedBox = null;
        }
    }

    // ============================== UI ==============================

    _buildUI() {
        // --- компактный вид ---
        this._compactBox = new St.BoxLayout({
            style_class: 'dynamic-island-compact-jarvis',
            x_expand: true,
            visible: false,
        });

        this._wave = new St.BoxLayout({ style_class: 'dynamic-island-jarvis-wave' });
        this._bars = [];
        for (let i = 0; i < 5; i++) {
            const bar = new St.Bin({ style_class: 'dynamic-island-jarvis-bar' });
            bar.height = 14;
            this._bars.push(bar);
            this._wave.add_child(bar);
        }

        this._dots = new St.BoxLayout({
            style_class: 'dynamic-island-jarvis-dots',
            visible: false,
        });
        this._dotList = [];
        for (let i = 0; i < 3; i++) {
            const dot = new St.Bin({ style_class: 'dynamic-island-jarvis-dot' });
            this._dotList.push(dot);
            this._dots.add_child(dot);
        }

        this._statusLabel = new St.Label({
            style_class: 'dynamic-island-jarvis-status',
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._compactBox.add_child(this._wave);
        this._compactBox.add_child(this._dots);
        this._compactBox.add_child(this._statusLabel);
        this._island.addCompactChild(this._compactBox);

        // --- развёрнутый вид ---
        this._expandedBox = new St.BoxLayout({
            style_class: 'dynamic-island-jarvis-expanded',
            vertical: true,
        });
        this._expandedBox._moduleId = 'jarvis';
        this._expandedBox._contentAvailable = false;

        // Шапка: цветной индикатор состояния · «Ева» · время ответа · ✕
        this._header = new St.BoxLayout({ style_class: 'dynamic-island-jarvis-header' });
        this._stateDot = new St.Widget({ style_class: 'dynamic-island-jarvis-state-dot' });
        this._titleLabel = new St.Label({
            text: 'Ева',
            style_class: 'dynamic-island-jarvis-title',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._titleSpacer = new St.Widget({ x_expand: true });
        this._timeLabel = new St.Label({
            text: '',
            style_class: 'dynamic-island-jarvis-time',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._closeBtn = new St.Button({
            style_class: 'dynamic-island-jarvis-close',
        });
        this._closeBtn.child = new St.Icon({ icon_name: 'window-close-symbolic', icon_size: 12 });
        this._closeBtn.connect('clicked', () => this._island.collapse());

        this._header.add_child(this._stateDot);
        this._header.add_child(this._titleLabel);
        this._header.add_child(this._titleSpacer);
        this._header.add_child(this._timeLabel);
        this._header.add_child(this._closeBtn);

        // Текст ответа
        this._responseLabel = new St.Label({
            style_class: 'dynamic-island-jarvis-response',
            x_expand: true,
        });
        this._responseLabel.clutter_text.line_wrap = true;
        this._responseLabel.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;

        // Кнопки: Копировать · Активировать · Пауза
        this._footer = new St.BoxLayout({ style_class: 'dynamic-island-jarvis-footer' });
        this._copyBtn = this._makeButton('edit-copy-symbolic', 'Копировать');
        this._activateBtn = this._makeButton('audio-input-microphone-symbolic', 'Активировать');
        this._pauseBtn = this._makeButton('media-playback-pause-symbolic', 'Пауза');
        this._copyBtn.connect('clicked', () => this._copyResponse());
        this._activateBtn.connect('clicked', () => this._callMethod('Activate'));
        this._pauseBtn.connect('clicked', () => this._callMethod('TogglePause'));
        this._footer.add_child(this._copyBtn);
        this._footer.add_child(this._activateBtn);
        this._footer.add_child(this._pauseBtn);

        this._expandedBox.add_child(this._header);
        this._expandedBox.add_child(this._responseLabel);
        this._expandedBox.add_child(this._footer);
        this._island.addExpandedChild(this._expandedBox);

        this._applyStateChip('offline');
        this._updatePauseButton('idle');
    }

    _makeButton(iconName, label) {
        const btn = new St.Button({ style_class: 'dynamic-island-jarvis-btn' });
        const box = new St.BoxLayout({ style_class: 'dynamic-island-jarvis-btn-content' });
        const icon = new St.Icon({ icon_name: iconName, icon_size: 13 });
        const lbl = new St.Label({ text: label });
        box.add_child(icon);
        box.add_child(lbl);
        btn.child = box;
        return btn;
    }

    // ============================== D-Bus ==============================

    _onAppeared() {
        try {
            const ProxyClass = Gio.DBusProxy.makeProxyWrapper(JarvisIface);
            this._proxy = new ProxyClass(Gio.DBus.session, BUS_NAME, OBJECT_PATH);
            this._signalIds = [
                this._proxy.connectSignal('StateChanged', (_p, _s, [state]) => {
                    this._onState(state);
                }),
                this._proxy.connectSignal('ResponseReady', (_p, _s, [text]) => {
                    this._onResponse(text);
                }),
            ];
            this._onResponse(this._proxy.LastResponse || '');
            this._onState(this._proxy.State || 'idle');
        } catch (e) {
            console.error('[DynamicIsland] JarvisModule: not connected to daemon:', e);
            this._onVanished();
        }
    }

    _onVanished() {
        if (this._proxy) {
            this._signalIds.forEach(id => this._proxy.disconnectSignal(id));
            this._proxy = null;
            this._signalIds = [];
        }
        this._onState('offline');
    }

    _callMethod(name) {
        if (!this._proxy) return;
        try {
            this._proxy[`${name}Sync`]();
        } catch (e) {
            console.error(`[DynamicIsland] JarvisModule: ${name} failed:`, e);
        }
    }

    _copyResponse() {
        if (!this._lastResponse) return;
        try {
            St.Clipboard.get_default().set_text(
                St.ClipboardType.CLIPBOARD, this._lastResponse);
        } catch (e) {
            console.error('[DynamicIsland] JarvisModule: copy failed:', e);
        }
    }

    // ============================== Состояние ==============================

    _onState(state) {
        this._state = state;
        this._stopTimers();
        this._applyStateChip(state);
        this._updatePauseButton(state);
        if (!this._compactBox) return;

        if (state === 'listening') {
            this._setMode('wave');
            this._statusLabel.text = 'Слушаю';
            this._compactBox.show();
            this._compactBox.remove_style_class_name('dynamic-island-jarvis-compact-speaking');
            this._island._setSlotOccupied('jarvis', true);
            this._startWave();
            this._startListenClock();
        } else if (state === 'thinking') {
            this._setMode('dots');
            this._statusLabel.text = 'Думаю';
            this._compactBox.show();
            this._compactBox.remove_style_class_name('dynamic-island-jarvis-compact-speaking');
            this._island._setSlotOccupied('jarvis', true);
            this._startDots();
        } else if (state === 'speaking') {
            this._setMode('wave');
            this._statusLabel.text = 'Отвечаю';
            this._compactBox.show();
            this._compactBox.add_style_class_name('dynamic-island-jarvis-compact-speaking');
            this._island._setSlotOccupied('jarvis', true);
            this._startWave();
            // Ответ уже есть — разворачиваем остров с текстом ответа
            if (this._expandedBox?._contentAvailable) {
                this._island._selectContent('jarvis');
                this._island.expand();
            }
        } else {
            // idle / paused / offline — отдаём остров часам
            this._compactBox.hide();
            this._compactBox.remove_style_class_name('dynamic-island-jarvis-compact-speaking');
            this._island._setSlotOccupied('jarvis', false);
            if (this._island._state === 'expanded'
                && this._island._activeModuleId === 'jarvis')
                this._island.collapse();
        }
    }

    _onResponse(text) {
        this._lastResponse = text || '';
        this._responseTime = this._lastResponse ? new Date() : null;
        if (this._responseLabel)
            this._responseLabel.text = this._lastResponse || '';
        if (this._timeLabel)
            this._timeLabel.text = this._responseTime
                ? this._responseTime.toLocaleTimeString('ru-RU',
                    { hour: '2-digit', minute: '2-digit' })
                : '';
        if (this._expandedBox)
            this._expandedBox._contentAvailable = this._lastResponse.length > 0;
    }

    _applyStateChip(state) {
        if (!this._stateDot) return;
        const meta = STATE_META[state] || STATE_META.offline;
        this._stateDot.style_class = `dynamic-island-jarvis-state-dot dynamic-island-jarvis-state-${meta.color}`;
        this._titleLabel.text = `Ева · ${meta.label}`;
    }

    _updatePauseButton(state) {
        if (!this._pauseBtn) return;
        const paused = state === 'paused';
        const box = this._pauseBtn.child;
        const icon = box.get_child_at_index(0);
        const label = box.get_child_at_index(1);
        icon.icon_name = paused
            ? 'media-playback-start-symbolic'
            : 'media-playback-pause-symbolic';
        label.text = paused ? 'Продолжить' : 'Пауза';
    }

    _setMode(mode) {
        this._wave.visible = (mode === 'wave');
        this._dots.visible = (mode === 'dots');
    }

    _stopTimers() {
        for (const id of this._timers) {
            if (id > 0)
                GLib.source_remove(id);
        }
        this._timers = [];
        this._listenStart = 0;
    }

    // Секундомер записи: «Слушаю 0:07» — видно, что запись идёт
    _startListenClock() {
        this._listenStart = Date.now();
        this._timers.push(GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1000, () => {
            if (this._state !== 'listening' || !this._listenStart)
                return GLib.SOURCE_REMOVE;
            const sec = Math.floor((Date.now() - this._listenStart) / 1000);
            const m = Math.floor(sec / 60);
            const s = String(sec % 60).padStart(2, '0');
            this._statusLabel.text = `Слушаю ${m}:${s}`;
            return GLib.SOURCE_CONTINUE;
        }));
    }

    _startWave() {
        const step = () => {
            this._tick++;
            for (let i = 0; i < this._bars.length; i++) {
                const bar = this._bars[i];
                const t = this._tick / 5 + i * 0.6;
                let v = 0.35 + 0.65 * (0.7 * Math.abs(Math.sin(t)) +
                                       0.3 * Math.abs(Math.sin(t * 2.13 + i * 1.7)));
                v = Math.max(0.12, Math.min(1.0, v));
                bar.ease_property('scale_y', v, {
                    duration: TICK_WAVE,
                    mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                });
            }
            return GLib.SOURCE_CONTINUE;
        };
        this._timers.push(GLib.timeout_add(GLib.PRIORITY_DEFAULT, TICK_WAVE, step));
    }

    _startDots() {
        const step = () => {
            this._tick++;
            for (let i = 0; i < this._dotList.length; i++) {
                const dot = this._dotList[i];
                let s = 0.3 + 0.7 * Math.abs(Math.sin(
                    (this._tick / 3) + i * (2 * Math.PI / 3)));
                if (this._state !== 'thinking')
                    s = 1.0;
                dot.ease_property('scale_y', s, {
                    duration: TICK_THINK,
                    mode: Clutter.AnimationMode.EASE_IN_OUT_QUAD,
                });
                dot.ease_property('scale_x', s, {
                    duration: TICK_THINK,
                    mode: Clutter.AnimationMode.EASE_IN_OUT_QUAD,
                });
            }
            return GLib.SOURCE_CONTINUE;
        };
        this._timers.push(GLib.timeout_add(GLib.PRIORITY_DEFAULT, TICK_THINK, step));
    }
}