import St from 'gi://St';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

export class NotificationsModule {
    constructor(island) {
        this._island = island;
        this._signalIds = [];
        this._hideTimeoutId = 0;
    }

    enable() {
        this._buildUI();
        this._signalIds.push(
            Main.messageTray.connect('queue-changed', this._onQueueChanged.bind(this))
        );
    }

    disable() {
        this._signalIds.forEach(id => Main.messageTray.disconnect(id));
        this._signalIds = [];
        if (this._hideTimeoutId) {
            GLib.source_remove(this._hideTimeoutId);
            this._hideTimeoutId = 0;
        }
        this._island._setSlotOccupied('notifications', false);
        if (this._compactBox) this._compactBox.destroy();
        this._compactBox = null;
    }

    _buildUI() {
        this._compactBox = new St.BoxLayout({
            style_class: 'dynamic-island-compact-notification',
            x_expand: true,
            reactive: true,
        });
        this._icon = new St.Icon({ icon_size: 16, style_class: 'dynamic-island-notification-icon' });
        this._label = new St.Label({ y_align: Clutter.ActorAlign.CENTER });

        this._compactBox.add_child(this._icon);
        this._compactBox.add_child(this._label);
        this._compactBox.connect('button-press-event', this._onCompactClick.bind(this));
        this._island.addCompactChild(this._compactBox);
        this._compactBox.hide();
    }

    _onCompactClick(actor, event) {
        if (event.get_button() !== Clutter.BUTTON_PRIMARY)
            return Clutter.EVENT_PROPAGATE;
        this._activateCurrent();
        return Clutter.EVENT_STOP;
    }

    _activateCurrent() {
        const tray = Main.messageTray;
        const notification = tray._notification ?? tray._notificationQueue?.at(-1);
        if (notification) {
            try {
                if (typeof notification.activate === 'function')
                    notification.activate();
                else if (notification.source && typeof notification.source.activate === 'function')
                    notification.source.activate();
            } catch (e) {
                console.debug('[DynamicIsland] Notification activate failed:', e.message);
            }
            try {
                if (typeof notification.dismiss === 'function')
                    notification.dismiss();
            } catch (e) {
                /* ignore */
            }
        }
        this._hideCompact();
    }

    _hideCompact() {
        if (this._hideTimeoutId) {
            GLib.source_remove(this._hideTimeoutId);
            this._hideTimeoutId = 0;
        }
        if (this._compactBox) {
            this._compactBox.hide();
            this._island._setSlotOccupied('notifications', false);
        }
    }

    _onQueueChanged() {
        const tray = Main.messageTray;
        const notification = tray._notification ?? tray._notificationQueue?.at(-1);
        if (!notification) return;

        this._label.text = notification.title || notification.source?.title || '';
        if (notification.source?.icon) {
            this._icon.gicon = notification.source.icon;
        } else if (notification.gicon) {
            this._icon.gicon = notification.gicon;
        } else {
            this._icon.icon_name = 'dialog-information-symbolic';
        }
        this._compactBox.show();
        this._island._setSlotOccupied('notifications', true);

        if (this._hideTimeoutId) GLib.source_remove(this._hideTimeoutId);
        this._hideTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 5000, () => {
            this._hideTimeoutId = 0;
            this._hideCompact();
            return GLib.SOURCE_REMOVE;
        });
    }
}
