import St from 'gi://St';
import Shell from 'gi://Shell';
import GObject from 'gi://GObject';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

export class PrivacyModule {
    constructor(island) {
        this._island = island;
        this._pollTimeoutId = 0;
    }

    enable() {
        this._micIndicator = new St.Bin({ style_class: 'dynamic-island-indicator dynamic-island-indicator-mic', visible: false });
        this._camIndicator = new St.Bin({ style_class: 'dynamic-island-indicator dynamic-island-indicator-cam', visible: false });

        this._island.addCompactChild(this._micIndicator);
        this._island.addCompactChild(this._camIndicator);

        const flags = GObject.BindingFlags.SYNC_CREATE;

        try {
            this._micMonitor = new Shell.MicrophoneMonitor();
            this._micMonitor.bind_property('mics-in-use', this._micIndicator, 'visible', flags);
        } catch (e) {
            console.debug('[DynamicIsland] Shell.MicrophoneMonitor unavailable:', e.message);
        }

        try {
            this._camMonitor = new Shell.CameraMonitor();
            this._camMonitor.bind_property('cameras-in-use', this._camIndicator, 'visible', flags);
        } catch (e) {
            console.warn('[DynamicIsland] Shell.CameraMonitor unavailable:', e.message);
            this._pollTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1000, () => {
                this._updateIndicators();
                return GLib.SOURCE_CONTINUE;
            });
        }
    }

    disable() {
        if (this._pollTimeoutId) {
            GLib.source_remove(this._pollTimeoutId);
            this._pollTimeoutId = 0;
        }
        this._micMonitor = null;
        this._camMonitor = null;
        if (this._micIndicator) { this._micIndicator.destroy(); this._micIndicator = null; }
        if (this._camIndicator) { this._camIndicator.destroy(); this._camIndicator = null; }
    }

    _updateIndicators() {
        const qs = Main.panel.statusArea.quickSettings;
        const privacy = qs?._privacy;
        if (!privacy) {
            this._micIndicator.visible = false;
            this._camIndicator.visible = false;
            return;
        }
        this._micIndicator.visible = privacy._micIndicator?.visible ?? false;
        this._camIndicator.visible = privacy._camIndicator?.visible ?? false;
    }
}
