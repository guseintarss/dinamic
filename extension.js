import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { DynamicIsland } from './modules/island.js';
import { ClockModule } from './modules/clock.js';
import { ClipboardModule } from './modules/clipboard.js';
import { MprisModule } from './modules/mpris.js';
import { NotificationsModule } from './modules/notifications.js';
import { OsdModule } from './modules/osd.js';
import { PrivacyModule } from './modules/privacy.js';
import { TimerModule } from './modules/timer.js';
import { JarvisModule } from './modules/jarvis.js';

// Settings keys that only affect layout/animation and can be re-applied to the
// live island without tearing down and rebuilding every module (which would
// otherwise happen, e.g., on every tick of a preferences slider drag).
const LAYOUT_ONLY_KEYS = new Set([
    'island-size', 'island-width', 'island-height', 'animation-speed',
]);

export default class DynamicIslandExtension extends Extension {
    enable() {
        console.debug('[DynamicIsland] Enabling extension');
        
        this._settings = this.getSettings();
        this._island = new DynamicIsland(this._settings);
        this._modules = [];

        this._modules.push(new ClockModule(this._island));

        if (this._settings.get_boolean('enable-mpris'))
            this._modules.push(new MprisModule(this._island));
        if (this._settings.get_boolean('enable-notifications'))
            this._modules.push(new NotificationsModule(this._island));
        if (this._settings.get_boolean('enable-privacy'))
            this._modules.push(new PrivacyModule(this._island));
        if (this._settings.get_boolean('enable-clipboard'))
            this._modules.push(new ClipboardModule(this._island));
        if (this._settings.get_boolean('enable-timer'))
            this._modules.push(new TimerModule(this._island));
        if (this._settings.get_boolean('enable-jarvis'))
            this._modules.push(new JarvisModule(this._island));

        this._modules.push(new OsdModule(this._island));

        this._modules.forEach(m => {
            try {
                m.enable();
            } catch (e) {
                console.error(`[DynamicIsland] Failed to enable ${m.constructor.name}:`, e);
            }
        });

        const timer = this._modules.find(m => m instanceof TimerModule);
        if (timer) this._island._timerModule = timer;

        this._settingsChangedId = this._settings.connect('changed', this._onSettingsChanged.bind(this));
        
        this._fullscreenChangedId = global.display.connect('in-fullscreen-changed', this._onFullscreenChanged.bind(this));
        this._onFullscreenChanged();
    }

    disable() {
        console.debug('[DynamicIsland] Disabling extension');
        
        if (this._settingsChangedId) {
            this._settings.disconnect(this._settingsChangedId);
            this._settingsChangedId = 0;
        }
        
        if (this._fullscreenChangedId) {
            global.display.disconnect(this._fullscreenChangedId);
            this._fullscreenChangedId = 0;
        }

        if (this._modules) {
            this._modules.forEach(m => {
                try {
                    m.disable();
                } catch (e) {
                    console.error(`[DynamicIsland] Failed to disable ${m.constructor.name}:`, e);
                }
            });
            this._modules = null;
        }

        if (this._island) {
            this._island.destroy();
            this._island = null;
        }
        
        this._settings = null;
    }

    _onSettingsChanged(settings, key) {
        if (key === 'vertical-offset') {
            this._island._updatePosition();
        } else if (LAYOUT_ONLY_KEYS.has(key)) {
            // Cheap path: resize/re-morph the existing island in place.
            // Without this, dragging a slider in prefs fires many rapid
            // 'changed' signals, each triggering a full disable()/enable()
            // (D-Bus reconnects, UI rebuild, animation restart) — very
            // heavy and visibly glitchy.
            this._island.refreshLayout();
        } else if (key === 'hide-fullscreen') {
            this._onFullscreenChanged();
        } else if (key === 'volume-in-island') {
            // Read live by the OSD module on the next OSD event; nothing to do.
        } else {
            // Module enable/disable toggles: a full rebuild is genuinely needed.
            this.disable();
            this.enable();
        }
    }

    _onFullscreenChanged() {
        const hide = this._settings.get_boolean('hide-fullscreen');
        if (!hide) {
            this._island.actor.show();
            return;
        }

        // Check fullscreen state of the primary monitor directly rather than
        // relying on the focused window: a fullscreen app can lose focus
        // (e.g. to a notification or another workspace) while remaining
        // fullscreen on the primary monitor, and the island should stay hidden.
        const primaryIndex = Main.layoutManager.primaryIndex;
        const inFullscreen = global.display.get_monitor_in_fullscreen(primaryIndex);

        if (inFullscreen)
            this._island.actor.hide();
        else
            this._island.actor.show();
    }
}