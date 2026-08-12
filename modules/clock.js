import St from 'gi://St';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

export class ClockModule {
    constructor(island) {
        this._island = island;
        this._timeoutId = 0;
        this._dateMenuVisible = null;
    }

    enable() {
        this._clockSettings = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
        this._label = new St.Label({
            style_class: 'dynamic-island-clock',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._label._moduleId = 'clock';
        this._island.addCompactChild(this._label);

        const dateMenu = Main.panel?.statusArea?.dateMenu;
        if (dateMenu) {
            this._dateMenuVisible = dateMenu.visible;
            dateMenu.hide();
        }

        this._update();
        this._timeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
            this._update();
            return GLib.SOURCE_CONTINUE;
        });
    }

    disable() {
        if (this._timeoutId) {
            GLib.source_remove(this._timeoutId);
            this._timeoutId = 0;
        }
        const dateMenu = Main.panel?.statusArea?.dateMenu;
        if (dateMenu && this._dateMenuVisible !== null)
            dateMenu.visible = this._dateMenuVisible;
        this._dateMenuVisible = null;
        if (this._label) {
            this._label.destroy();
            this._label = null;
        }
    }

    _update() {
        const format = this._clockSettings.get_string('clock-format') === '12h'
            ? '%I:%M %p'
            : '%H:%M';
        this._label.text = GLib.DateTime.new_now_local().format(format);
    }
}
