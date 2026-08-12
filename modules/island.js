import St from 'gi://St';
import Clutter from 'gi://Clutter';
import Graphene from 'gi://Graphene';
import Shell from 'gi://Shell';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { SpringAnimator } from './animator.js';

export class DynamicIsland {
    constructor(settings) {
        this._settings = settings;
        this._state = null;
        this._compactChildren = [];
        this._expandedChildren = [];
        this._activeModuleId = null;
        this._slotOccupants = new Set();
        this._collapseTimeoutId = 0;
        this._priorities = {
            'mpris': 3,
            'clipboard': 2,
            'timer': 1,
            'notifications': 1,
            'osd': 4,
            'jarvis': 4
        };
        this._TAB_LABELS = {
            'mpris': 'Music',
            'clipboard': 'Clipboard',
            'timer': 'Timer',
            'notifications': 'Notifications',
            'jarvis': 'Jarvis',
        };
        this._buildUI();
    }

    _buildUI() {
        this.actor = new St.Widget({
            name: 'dynamic-island',
            style_class: 'dynamic-island-container',
        });

        this._pill = new St.BoxLayout({
            name: 'dynamic-island-pill',
            style_class: 'dynamic-island-content',
            vertical: true,
            reactive: true,
            track_hover: true,
            can_focus: true,
        });
        this._pill.pivot_point = new Graphene.Point({ x: 0.5, y: 0.5 });
        // Clip children to the pill's rounded-rect bounds. Without this, content
        // (long titles, the OSD bar, control buttons) can render outside the
        // rounded corners, especially mid-animation while the pill is still small.
        this._pill.clip_to_allocation = true;
        const initialScale = this._settings.get_int('island-size') / 100;
        this._pill.width = this._settings.get_int('island-width') * initialScale;
        this._pill.height = this._settings.get_int('island-height') * initialScale;

        this.actor.add_child(this._pill);

        this._compactBin = new St.BoxLayout({ name: 'dynamic-island-compact', x_expand: true });
        this._expandedBin = new St.BoxLayout({ name: 'dynamic-island-expanded', vertical: true, x_expand: true, visible: false });

        this._tabsBox = new St.BoxLayout({
            name: 'dynamic-island-tabs',
            style_class: 'dynamic-island-tabs',
            x_align: Clutter.ActorAlign.CENTER,
            visible: false,
        });
        this._contentBox = new St.BoxLayout({ name: 'dynamic-island-content-box', vertical: true, x_expand: true, y_expand: true });

        this._expandedBin.add_child(this._tabsBox);
        this._expandedBin.add_child(this._contentBox);

        this._pill.add_child(this._compactBin);
        this._pill.add_child(this._expandedBin);

        Main.uiGroup.add_child(this.actor);

        this._monitorsChangedId = Main.layoutManager.connect('monitors-changed', this._updatePosition.bind(this));
        this._updatePosition();

        this._pill.connect('enter-event', this._onHover.bind(this));
        this._pill.connect('leave-event', this._onLeave.bind(this));
        this._pill.connect('button-press-event', this._onClick.bind(this));

        this._globalClickId = global.stage.connect('button-press-event', (actor, event) => {
            const source = event.get_source();
            if (this._state === 'expanded' && source && !this.actor.contains(source)) {
                this.collapse();
            }
        });

        this._keybindingId = global.stage.connect('key-press-event', (actor, event) => {
            if (this._state === 'expanded' && event.get_key_symbol() === Clutter.KEY_Escape) {
                this.collapse();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });

        this._setState('compact');
    }

    _updatePosition() {
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor) return;
        this.actor.width = monitor.width;
        this.actor.set_position(
            monitor.x,
            monitor.y + this._settings.get_int('vertical-offset')
        );
        this._centerPill();
    }

    _centerPill() {
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor) return;
        const pillWidth = this._pill.width || 0;
        this._pill.x = Math.max(0, Math.round((monitor.width - pillWidth) / 2));
    }

    addCompactChild(child) {
        // _compactBin is a horizontal BoxLayout, so its main axis is x: children
        // are packed left-to-right at their natural width and x_align has no
        // effect there. What actually needs centering is the cross axis (y),
        // otherwise children can appear misaligned/clipped vertically.
        child.y_align = Clutter.ActorAlign.CENTER;
        child.x_expand = false;
        this._compactBin.add_child(child);
        this._compactChildren.push(child);
    }

    addExpandedChild(child) {
        this._contentBox.add_child(child);
        this._expandedChildren.push(child);
    }

    _hasExpandedContent() {
        return this._expandedChildren.some(child => child._contentAvailable);
    }

    _onContentLost(moduleId) {
        if (this._state !== 'expanded') return;
        if (this._activeModuleId === moduleId || !this._activeModuleId) {
            const best = this._pickBest();
            if (best)
                this._selectContent(best._moduleId);
            else
                this.collapse();
        }
    }

    _pickBest() {
        let best = null;
        let bestPriority = -1;
        this._expandedChildren.forEach(child => {
            if (child._contentAvailable) {
                const priority = this._priorities[child._moduleId] || 0;
                if (priority > bestPriority) {
                    bestPriority = priority;
                    best = child;
                }
            }
        });
        return best;
    }

    _selectContent(preferredId = null) {
        const available = this._expandedChildren.filter(child => child._contentAvailable);
        let target = null;
        if (preferredId)
            target = available.find(child => child._moduleId === preferredId) || null;
        if (!target)
            target = this._pickBest();
        if (!target) {
            this._activeModuleId = null;
            this._syncTabs();
            return;
        }
        this._activeModuleId = target._moduleId;
        this._expandedChildren.forEach(child => {
            child.visible = (child === target);
        });
        this._syncTabs();
    }

    _syncTabs() {
        this._tabsBox.destroy_all_children();
        const available = this._expandedChildren.filter(child => child._contentAvailable);
        if (available.length < 2) {
            this._tabsBox.visible = false;
            return;
        }
        this._tabsBox.visible = true;
        available.forEach(child => {
            const btn = new St.Button({ style_class: 'dynamic-island-tab' });
            btn.child = new St.Label({
                text: this._TAB_LABELS[child._moduleId] || child._moduleId || 'Tab',
            });
            if (child._moduleId === this._activeModuleId)
                btn.add_style_class_name('dynamic-island-tab-active');
            btn.connect('clicked', () => this._selectContent(child._moduleId));
            this._tabsBox.add_child(btn);
        });
    }

    _setState(state) {
        if (this._state === state) return;
        if (state === 'compact' && this._collapseTimeoutId) {
            GLib.source_remove(this._collapseTimeoutId);
            this._collapseTimeoutId = 0;
        }
        this._state = state;
        console.debug(`[DynamicIsland] State changed to ${state}`);

        this._stopHeartbeat();

        const scale = this._settings.get_int('island-size') / 100;
        const speed = this._settings.get_int('animation-speed');

        let width, height, cornerRadius;

        if (state === 'compact') {
            width = this._settings.get_int('island-width') * scale;
            height = this._settings.get_int('island-height') * scale;
            cornerRadius = height / 2;
            this._compactBin.visible = true;
            this._expandedBin.visible = false;
        } else if (state === 'expanded') {
            width = 460 * scale;
            height = 190 * scale;
            cornerRadius = 32 * scale;
            this._compactBin.visible = false;
            this._expandedBin.visible = true;
        }

        this._morph(width, height, cornerRadius, state === 'expanded' ? 500 * (100 / speed) : 250 * (100 / speed));
    }

    _morph(width, height, cornerRadius, duration) {
        if (this._state === 'expanded') {
            if (!this._blurEffect) {
                this._blurEffect = new Shell.BlurEffect({
                    radius: 16,
                    mode: Shell.BlurMode.BACKGROUND,
                });
                this._pill.add_effect(this._blurEffect);
            }
            this._pill.scale_x = 0.96;
            this._pill.scale_y = 0.96;
        } else {
            if (this._blurEffect) {
                this._pill.remove_effect(this._blurEffect);
                this._blurEffect = null;
            }
        }

        const animProps = { width, height, cornerRadius, scale_x: 1, scale_y: 1 };

        if (this._animator) this._animator.stop();
        this._animator = new SpringAnimator(this._pill, animProps, {
            stiffness: 280,
            damping: 26,
            duration: duration,
            onUpdate: () => this._centerPill(),
            onComplete: () => {
                this._centerPill();
                console.debug('[DynamicIsland] Morph complete');
            }
        });
        this._animator.play();
    }

    _heartbeat() {
        if (this._heartbeatTimeline) return;
        if (this._state === 'expanded') return;

        const duration = 280;
        this._heartbeatTimeline = new Clutter.Timeline({ actor: this._pill, duration: duration });
        this._heartbeatTimeline.connect('new-frame', (timeline) => {
            const t = Math.min(timeline.get_elapsed_time() / duration, 1);
            const s = 1 + 0.07 * Math.sin(Math.PI * t);
            this._pill.scale_x = s;
            this._pill.scale_y = s;
        });
        this._heartbeatTimeline.connect('completed', () => {
            this._pill.scale_x = 1;
            this._pill.scale_y = 1;
            this._heartbeatTimeline = null;
        });
        this._heartbeatTimeline.start();
    }

    _stopHeartbeat() {
        if (this._heartbeatTimeline) {
            this._heartbeatTimeline.stop();
            this._heartbeatTimeline = null;
            this._pill.scale_x = 1;
            this._pill.scale_y = 1;
        }
    }

    _onHover(actor, event) {
        if (this._collapseTimeoutId) {
            GLib.source_remove(this._collapseTimeoutId);
            this._collapseTimeoutId = 0;
        }
        if (this._state === 'expanded') return;
        if (this._hasExpandedContent()) {
            this._selectContent();
            this._setState('expanded');
        } else {
            this._heartbeat();
        }
    }

    _onLeave(actor, event) {
        this._stopHeartbeat();
        if (this._state === 'expanded') {
            if (this._collapseTimeoutId) return;
            this._collapseTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
                this._collapseTimeoutId = 0;
                this._setState('compact');
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    _isInsideButton(source) {
        let node = source;
        while (node) {
            if (node instanceof St.Button && node !== this._pill)
                return true;
            if (node === this._pill)
                return false;
            node = typeof node.get_parent === 'function' ? node.get_parent() : null;
        }
        return false;
    }

    _onClick(actor, event) {
        if (event.get_button() !== Clutter.BUTTON_PRIMARY) return;
        if (this._isInsideButton(event.get_source())) return;
        if (this._state === 'expanded') {
            this.collapse();
            return;
        }
        if (this._timerModule && !this._hasExpandedContent()) {
            this._timerModule.toggle();
            return;
        }
        if (!this._hasExpandedContent()) {
            // Nothing to show and no timer to start — give a small tactile
            // acknowledgement instead of morphing into an empty expanded pill.
            this._heartbeat();
            return;
        }
        this._selectContent();
        this.expand();
    }

    expand() { this._setState('expanded'); }
    collapse() { this._setState('compact'); }

    // Re-applies size/animation-speed settings to the current state without
    // tearing down modules. _setState() no-ops when the state string hasn't
    // changed, so we clear it first to force a recompute of dimensions.
    refreshLayout() {
        const current = this._state;
        this._state = null;
        this._setState(current);
    }

    _setSlotOccupied(moduleId, occupied) {
        if (occupied) this._slotOccupants.add(moduleId);
        else this._slotOccupants.delete(moduleId);
        const clock = this._compactChildren.find(c => c._moduleId === 'clock');
        if (clock) clock.visible = this._slotOccupants.size === 0;
    }

    destroy() {
        this._stopHeartbeat();
        if (this._collapseTimeoutId) {
            GLib.source_remove(this._collapseTimeoutId);
            this._collapseTimeoutId = 0;
        }
        if (this._monitorsChangedId) {
            Main.layoutManager.disconnect(this._monitorsChangedId);
            this._monitorsChangedId = 0;
        }
        if (this._globalClickId) {
            global.stage.disconnect(this._globalClickId);
            this._globalClickId = 0;
        }
        if (this._keybindingId) {
            global.stage.disconnect(this._keybindingId);
            this._keybindingId = 0;
        }
        if (this._animator) this._animator.stop();

        this.actor.destroy();
    }
}
