import Clutter from 'gi://Clutter';
import St from 'gi://St';

/**
 * SpringAnimator: Implements a physics-based spring animation using Clutter.Timeline.
 * Stiffness: ~280, Damping: ~26 to achieve the signature Apple-like overshoot and fluid morphing.
 */
export class SpringAnimator {
    constructor(actor, properties, options = {}) {
        this._actor = actor;
        this._properties = properties; // e.g., { width: 350, height: 120, cornerRadius: 24 }
        this._stiffness = options.stiffness || 280;
        this._damping = options.damping || 26;
        this._mass = options.mass || 1;
        this._duration = options.duration || 500;
        this._onComplete = options.onComplete || null;
        this._onUpdate = options.onUpdate || null;
        
        this._timeline = null;
        this._velocities = {};
        this._lastTime = 0;
    }

    play() {
        this.stop();

        // Respect system "Reduce Animation" setting
        const stSettings = St.Settings.get();
        const enableAnimations = stSettings.enable_animations;
        const duration = enableAnimations ? this._duration : 0;

        if (duration === 0) {
            for (const prop in this._properties) {
                this._setProp(prop, this._properties[prop]);
            }
            if (this._onComplete) this._onComplete();
            return;
        }

        this._velocities = {};
        for (const prop in this._properties) {
            this._velocities[prop] = 0;
        }
        
        this._lastTime = 0;

        this._timeline = new Clutter.Timeline({ actor: this._actor, duration: duration });
        this._timeline.connect('new-frame', (timeline) => {
            this._onNewFrame(timeline);
            if (this._onUpdate) this._onUpdate();
        });
        this._timeline.connect('completed', () => {
            for (const prop in this._properties) {
                this._setProp(prop, this._properties[prop]);
            }
            if (this._onComplete) this._onComplete();
        });
        
        this._timeline.start();
    }

    stop() {
        if (this._timeline) {
            this._timeline.stop();
            this._timeline = null;
        }
    }

    _setProp(prop, value) {
        if (prop === 'cornerRadius') {
            this._actor.set_style(`border-radius: ${Math.round(value)}px;`);
        } else if (prop === 'opacity') {
            this._actor.set_opacity(value);
        } else {
            this._actor[prop] = value;
        }
    }

    _getProp(prop) {
        if (prop === 'cornerRadius') {
            const style = this._actor.get_style() || '';
            const match = style.match(/border-radius:\s*(\d+)px/);
            return match ? parseInt(match[1]) : 0;
        } else if (prop === 'opacity') {
            return this._actor.get_opacity();
        } else {
            return this._actor[prop] !== undefined ? this._actor[prop] : 0;
        }
    }

    _onNewFrame(timeline) {
        const t = timeline.get_elapsed_time() / 1000;
        let dt = t - this._lastTime;
        
        // Prevent huge initial delta time jumps
        if (this._lastTime === 0) dt = 1 / 60; 
        if (dt <= 0) dt = 1 / 60;
        this._lastTime = t;

        const k = this._stiffness;
        const c = this._damping;
        const m = this._mass;

        for (const prop in this._properties) {
            const target = this._properties[prop];
            const current = this._getProp(prop);
            const v = this._velocities[prop] || 0;

            const springForce = -k * (current - target);
            const dampingForce = -c * v;
            const a = (springForce + dampingForce) / m;

            const newV = v + a * dt;
            let newPos = current + newV * dt;

            // Snap to target when extremely close to prevent micro-jitters
            if (Math.abs(target - newPos) < 0.1 && Math.abs(newV) < 0.1) {
                newPos = target;
                this._velocities[prop] = 0;
            } else {
                this._velocities[prop] = newV;
            }

            this._setProp(prop, newPos);
        }
    }
}