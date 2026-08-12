import St from 'gi://St';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

// Must stay in sync with the `.dynamic-island-osd-bar` width in stylesheet.css.
// Kept small enough to fit inside the default compact island width (150px)
// alongside its icon and padding — a wider value overflowed the pill.
const OSD_BAR_WIDTH = 56;

export class OsdModule {
    constructor(island) {
        this._island = island;
        this._originals = null;
        this._hideTimeoutId = 0;
    }

    enable() {
        this._buildUI();
        this._osdManager = Main.osdWindowManager;
        this._originals = {
            show: this._osdManager.show.bind(this._osdManager),
            showOne: this._osdManager.showOne.bind(this._osdManager),
            showAll: this._osdManager.showAll.bind(this._osdManager),
        };
        this._osdManager.show = this._interceptShow.bind(this);
        this._osdManager.showOne = this._interceptShowOne.bind(this);
        this._osdManager.showAll = this._interceptShowAll.bind(this);
    }

    disable() {
        if (this._originals && this._osdManager) {
            this._osdManager.show = this._originals.show;
            this._osdManager.showOne = this._originals.showOne;
            this._osdManager.showAll = this._originals.showAll;
            this._originals = null;
        }
        if (this._hideTimeoutId) {
            GLib.source_remove(this._hideTimeoutId);
            this._hideTimeoutId = 0;
        }
        this._island._setSlotOccupied('osd', false);
        if (this._compactBox) this._compactBox.destroy();
        this._compactBox = null;
    }

    _buildUI() {
        this._compactBox = new St.BoxLayout({
            style_class: 'dynamic-island-compact-osd',
            x_expand: true,
            visible: false,
        });

        this._icon = new St.Icon({ icon_size: 16, y_align: Clutter.ActorAlign.CENTER });
        this._progressBar = new St.Widget({
            style_class: 'dynamic-island-osd-bar',
            x_expand: false,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._progressFill = new St.Widget({
            style_class: 'dynamic-island-osd-bar-fill',
            width: 0,
        });
        this._progressBar.add_child(this._progressFill);

        this._compactBox.add_child(this._icon);
        this._compactBox.add_child(this._progressBar);

        this._island.addCompactChild(this._compactBox);
    }

    _isVolume(icon) {
        const name = (icon && (icon.icon_name || '')) || '';
        return name.startsWith('audio-volume-');
    }

    _volumeInIsland() {
        return this._island?._settings?.get_boolean('volume-in-island') === true;
    }

    _interceptShow(icon, label, levels) {
        if (this._isVolume(icon) && !this._volumeInIsland()) {
            this._originals.show(icon, label, levels);
            return;
        }
        if (!Array.isArray(levels)) return;
        for (const entry of levels) {
            if (entry) {
                const { level, maxLevel = -1 } = entry;
                this._showOsd(icon, label, level, maxLevel);
                return;
            }
        }
    }

    _interceptShowOne(monitorIndex, icon, label, level, maxLevel) {
        if (this._isVolume(icon) && !this._volumeInIsland()) {
            this._originals.showOne(monitorIndex, icon, label, level, maxLevel);
            return;
        }
        this._showOsd(icon, label, level, maxLevel);
    }

    _interceptShowAll(icon, label, level, maxLevel) {
        if (this._isVolume(icon) && !this._volumeInIsland()) {
            this._originals.showAll(icon, label, level, maxLevel);
            return;
        }
        this._showOsd(icon, label, level, maxLevel);
    }

    _showOsd(icon, label, level, maxLevel) {
        if (icon) this._icon.icon_name = icon.icon_name || 'media-playback-start-symbolic';

        const percent = maxLevel > 0 ? (level / maxLevel) : 0;
        this._progressFill.width = Math.round(OSD_BAR_WIDTH * percent);

        this._compactBox.show();
        this._island._setSlotOccupied('osd', true);

        if (this._hideTimeoutId) GLib.source_remove(this._hideTimeoutId);
        this._hideTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 2000, () => {
            this._hideTimeoutId = 0;
            this._compactBox.hide();
            this._island._setSlotOccupied('osd', false);
            return GLib.SOURCE_REMOVE;
        });
    }
}
