import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import Gio from 'gi://Gio';
import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

export default class DynamicIslandPrefs extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        
        const page = new Adw.PreferencesPage();
        window.add(page);

        const generalGroup = new Adw.PreferencesGroup({ title: 'General' });
        page.add(generalGroup);

        // Island Size
        const sizeRow = new Adw.ActionRow({ title: 'Island Size (%)' });
        const sizeScale = new Gtk.Scale({
            orientation: Gtk.Orientation.HORIZONTAL,
            adjustment: new Gtk.Adjustment({
                value: settings.get_int('island-size'),
                lower: 50, upper: 150, step_increment: 5,
            }),
            digits: 0, draw_value: true, hexpand: true,
        });
        sizeScale.connect('value-changed', () => settings.set_int('island-size', Math.round(sizeScale.get_value())));
        sizeRow.add_suffix(sizeScale);
        generalGroup.add(sizeRow);

        // Island Width
        const widthRow = new Adw.ActionRow({ title: 'Island Width (px)' });
        const widthScale = new Gtk.Scale({
            orientation: Gtk.Orientation.HORIZONTAL,
            adjustment: new Gtk.Adjustment({
                value: settings.get_int('island-width'),
                lower: 60, upper: 400, step_increment: 10,
            }),
            digits: 0, draw_value: true, hexpand: true,
        });
        widthScale.connect('value-changed', () => settings.set_int('island-width', Math.round(widthScale.get_value())));
        widthRow.add_suffix(widthScale);
        generalGroup.add(widthRow);

        // Island Height
        const heightRow = new Adw.ActionRow({ title: 'Island Height (px)' });
        const heightScale = new Gtk.Scale({
            orientation: Gtk.Orientation.HORIZONTAL,
            adjustment: new Gtk.Adjustment({
                value: settings.get_int('island-height'),
                lower: 26, upper: 100, step_increment: 2,
            }),
            digits: 0, draw_value: true, hexpand: true,
        });
        heightScale.connect('value-changed', () => settings.set_int('island-height', Math.round(heightScale.get_value())));
        heightRow.add_suffix(heightScale);
        generalGroup.add(heightRow);

        // Animation Speed
        const speedRow = new Adw.ActionRow({ title: 'Animation Speed (%)' });
        const speedScale = new Gtk.Scale({
            orientation: Gtk.Orientation.HORIZONTAL,
            adjustment: new Gtk.Adjustment({
                value: settings.get_int('animation-speed'),
                lower: 50, upper: 200, step_increment: 10,
            }),
            digits: 0, draw_value: true, hexpand: true,
        });
        speedScale.connect('value-changed', () => settings.set_int('animation-speed', Math.round(speedScale.get_value())));
        speedRow.add_suffix(speedScale);
        generalGroup.add(speedRow);

        // Vertical Offset
        const offsetRow = new Adw.ActionRow({ title: 'Vertical Offset (px)' });
        const offsetSpin = new Gtk.SpinButton({
            adjustment: new Gtk.Adjustment({
                value: settings.get_int('vertical-offset'),
                lower: -100, upper: 100, step_increment: 1,
            }),
        });
        offsetSpin.connect('value-changed', () => settings.set_int('vertical-offset', Math.round(offsetSpin.get_value())));
        offsetRow.add_suffix(offsetSpin);
        generalGroup.add(offsetRow);

        // Fullscreen behavior
        const fsRow = new Adw.ActionRow({ title: 'Auto-hide on Fullscreen' });
        const fsSwitch = new Gtk.Switch({ active: settings.get_boolean('hide-fullscreen'), valign: Gtk.Align.CENTER });
        settings.bind('hide-fullscreen', fsSwitch, 'active', Gio.SettingsBindFlags.DEFAULT);
        fsRow.add_suffix(fsSwitch);
        generalGroup.add(fsRow);

        // Volume OSD in island
        const volumeRow = new Adw.ActionRow({ title: 'Show Volume OSD in Island' });
        const volumeSwitch = new Gtk.Switch({ active: settings.get_boolean('volume-in-island'), valign: Gtk.Align.CENTER });
        settings.bind('volume-in-island', volumeSwitch, 'active', Gio.SettingsBindFlags.DEFAULT);
        volumeRow.add_suffix(volumeSwitch);
        generalGroup.add(volumeRow);

        const modulesGroup = new Adw.PreferencesGroup({ title: 'Modules' });
        page.add(modulesGroup);

        const createModuleSwitch = (key, title) => {
            const row = new Adw.ActionRow({ title });
            const sw = new Gtk.Switch({ active: settings.get_boolean(key), valign: Gtk.Align.CENTER });
            settings.bind(key, sw, 'active', Gio.SettingsBindFlags.DEFAULT);
            row.add_suffix(sw);
            modulesGroup.add(row);
        };

        createModuleSwitch('enable-mpris', 'Media Player (MPRIS)');
        createModuleSwitch('enable-notifications', 'Notifications');
        createModuleSwitch('enable-privacy', 'Privacy Indicators (Mic/Cam)');
        createModuleSwitch('enable-clipboard', 'Clipboard History');
        createModuleSwitch('enable-timer', 'Timer');
        createModuleSwitch('enable-jarvis', 'Jarvis Assistant (Ева)');
    }
}