import St from 'gi://St';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';

const DEFAULT_TIMER_SECONDS = 60;
const MIN_TIMER_SECONDS = 10;
const MAX_TIMER_SECONDS = 3600;
const TIMER_SCROLL_STEP = 30;

export class TimerModule {
    constructor(island) {
        this._island = island;
        this._duration = 0;
        this._remaining = 0;
        this._timeoutId = 0;
    }

    enable() {
        this._buildUI();
    }

    disable() {
        this.stopTimer();
        if (this._compactBox) this._compactBox.destroy();
        this._compactBox = null;
    }

    _buildUI() {
        this._compactBox = new St.BoxLayout({
            style_class: 'dynamic-island-compact-timer',
            x_expand: true,
            reactive: true,
            visible: false,
        });
        this._ring = new St.DrawingArea({ style_class: 'dynamic-island-timer-ring', width: 24, height: 24 });
        this._ring.connect('repaint', this._drawRing.bind(this));
        this._label = new St.Label({ text: '00:00', y_align: Clutter.ActorAlign.CENTER });

        this._compactBox.add_child(this._ring);
        this._compactBox.add_child(this._label);
        this._compactBox.connect('scroll-event', this._onScroll.bind(this));
        this._island.addCompactChild(this._compactBox);
    }

    _onScroll(actor, event) {
        const up = event.get_scroll_direction() === Clutter.ScrollDirection.UP;
        this.adjustTimer(up ? TIMER_SCROLL_STEP : -TIMER_SCROLL_STEP);
        return Clutter.EVENT_STOP;
    }

    adjustTimer(deltaSeconds) {
        if (!this._timeoutId && !this._compactBox.visible) {
            const seconds = Math.min(MAX_TIMER_SECONDS,
                Math.max(MIN_TIMER_SECONDS, DEFAULT_TIMER_SECONDS + deltaSeconds));
            this.startTimer(seconds);
            return;
        }
        this._remaining = Math.min(MAX_TIMER_SECONDS,
            Math.max(MIN_TIMER_SECONDS, this._remaining + deltaSeconds));
        this._duration = Math.max(this._duration, this._remaining);
        this._updateTimer();
    }

    toggle() {
        if (this._timeoutId) this.stopTimer();
        else this.startTimer(DEFAULT_TIMER_SECONDS);
    }

    startTimer(seconds) {
        this._duration = seconds;
        this._remaining = seconds;
        this._compactBox.show();
        this._island._setSlotOccupied('timer', true);
        this._updateTimer();

        if (this._timeoutId) GLib.source_remove(this._timeoutId);
        this._timeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
            this._remaining--;
            this._updateTimer();
            if (this._remaining <= 0) {
                this._timeoutId = 0;
                this.stopTimer();
                return GLib.SOURCE_REMOVE;
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    stopTimer() {
        if (this._timeoutId) {
            GLib.source_remove(this._timeoutId);
            this._timeoutId = 0;
        }
        this._duration = 0;
        this._remaining = 0;
        this._updateTimer();
        if (this._compactBox) {
            this._compactBox.hide();
            this._island._setSlotOccupied('timer', false);
        }
    }

    _updateTimer() {
        const mins = Math.floor(this._remaining / 60).toString().padStart(2, '0');
        const secs = (this._remaining % 60).toString().padStart(2, '0');
        this._label.text = `${mins}:${secs}`;
        this._ring.queue_repaint();
    }

    _drawRing(area) {
        const cr = area.get_context();
        const [width, height] = area.get_surface_size();
        const radius = Math.min(width, height) / 2 - 2;
        const progress = this._duration > 0 ? this._remaining / this._duration : 0;

        // Background ring
        cr.setSourceRGBA(1, 1, 1, 0.2);
        cr.setLineWidth(2);
        cr.arc(width / 2, height / 2, radius, 0, 2 * Math.PI);
        cr.stroke();

        // Progress ring
        cr.setSourceRGBA(1, 1, 1, 1);
        cr.setLineWidth(2);
        cr.arc(width / 2, height / 2, radius, -Math.PI / 2, -Math.PI / 2 + progress * 2 * Math.PI);
        cr.stroke();
    }
}
