import St from 'gi://St';
import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

const MAX_ENTRIES = 4;
const IMAGE_MIMES = ['image/png', 'image/jpeg'];

export class ClipboardModule {
    constructor(island) {
        this._island = island;
        this._entries = [];
        this._peekPending = false;
        this._ownerChangeId = 0;
        this._clipboard = null;
        this._lastImageBytes = null;
    }

    enable() {
        this._buildUI();
        this._cleanupOldImages();
        this._clipboard = St.Clipboard.get_default();
        this._selection = global.display.get_selection();
        this._ownerChangeId = this._selection.connect('owner-changed', this._onOwnerChange.bind(this));
        this._refresh();
    }

    _cleanupOldImages() {
        // GLib.Dir.open() throws (rather than returning null) if the tmp dir
        // can't be opened; without this guard that exception would propagate
        // out of enable() and, depending on the caller, could skip the rest
        // of module setup.
        let dir;
        try {
            dir = GLib.Dir.open(GLib.get_tmp_dir(), 0);
        } catch (e) {
            console.warn('[DynamicIsland] Could not open tmp dir for cleanup:', e.message);
            return;
        }
        if (!dir) return;
        let name;
        while ((name = dir.read_name()) !== null) {
            if (name.startsWith('dynamic-island-') && name.endsWith('.png')) {
                const file = Gio.File.new_for_path(GLib.build_filenamev([GLib.get_tmp_dir(), name]));
                try {
                    file.delete(null);
                } catch (e) {
                    /* ignore */
                }
            }
        }
    }

    disable() {
        if (this._selection && this._ownerChangeId) {
            this._selection.disconnect(this._ownerChangeId);
            this._ownerChangeId = 0;
        }
        this._selection = null;
        this._clipboard = null;
        if (this._expandedBox) this._expandedBox.destroy();
        this._expandedBox = null;
        this._entries = [];
        this._lastImageBytes = null;
    }

    _buildUI() {
        this._expandedBox = new St.BoxLayout({
            style_class: 'dynamic-island-clipboard',
            vertical: true,
            x_expand: true,
            y_expand: true,
            visible: false,
        });
        this._expandedBox._moduleId = 'clipboard';

        this._title = new St.Label({
            style_class: 'dynamic-island-clipboard-title',
            text: 'Clipboard',
            x_align: Clutter.ActorAlign.START,
        });
        this._entriesBox = new St.BoxLayout({ vertical: true, x_expand: true, y_expand: true });

        this._expandedBox.add_child(this._title);
        this._expandedBox.add_child(this._entriesBox);

        this._island.addExpandedChild(this._expandedBox);
        this._expandedBox._contentAvailable = false;
        this._render();
    }

    _onOwnerChange() {
        this._refresh();
    }

    _refresh() {
        if (this._peekPending || !this._clipboard) return;
        this._peekPending = true;

        const mimes = this._clipboard.get_mimetypes(St.ClipboardType.CLIPBOARD) || [];
        if (mimes.some(m => IMAGE_MIMES.includes(m))) {
            this._clipboard.get_content(St.ClipboardType.CLIPBOARD, 'image/png', (clipboard, bytes) => {
                this._peekPending = false;
                if (bytes && bytes.get_size() > 0)
                    this._addImage(bytes);
                else
                    this._peekText();
            });
        } else {
            this._peekText();
        }
    }

    _peekText() {
        if (!this._clipboard) return;
        this._clipboard.get_text(St.ClipboardType.CLIPBOARD, (clipboard, text) => {
            this._peekPending = false;
            if (text && text.trim().length > 0)
                this._addText(text);
        });
    }

    _addText(text) {
        this._pushEntry({ kind: 'text', text });
    }

    _addImage(bytes) {
        if (this._lastImageBytes && this._lastImageBytes.equal(bytes)) return;
        this._lastImageBytes = bytes;

        const path = GLib.build_filenamev([GLib.get_tmp_dir(), `dynamic-island-${Date.now()}.png`]);
        const file = Gio.File.new_for_path(path);
        file.replace_contents_async(bytes.toArray(), null, false, Gio.FileCreateFlags.NONE, null, (f, res) => {
            try {
                f.replace_contents_finish(res);
            } catch (e) {
                return;
            }
            this._pushEntry({ kind: 'image', path });
        });
    }

    _pushEntry(entry) {
        const key = entry.kind === 'text' ? entry.text : entry.path;
        this._entries = this._entries.filter(e => (e.kind === 'text' ? e.text : e.path) !== key);
        this._entries.unshift(entry);
        if (this._entries.length > MAX_ENTRIES)
            this._entries.length = MAX_ENTRIES;
        this._render();
    }

    _render() {
        this._entriesBox.destroy_all_children();
        this._entries.forEach(entry => {
            this._entriesBox.add_child(this._createRow(entry));
        });
        const hasContent = this._entries.length > 0;
        if (this._expandedBox._contentAvailable && !hasContent)
            this._island._onContentLost('clipboard');
        this._expandedBox._contentAvailable = hasContent;
    }

    _createRow(entry) {
        const row = new St.Button({ style_class: 'dynamic-island-clipboard-entry', x_expand: true });
        row.connect('clicked', () => this._recopy(entry));

        if (entry.kind === 'text') {
            const label = new St.Label({
                text: entry.text,
                style_class: 'dynamic-island-clipboard-text',
                x_expand: true,
            });
            if (label.clutter_text)
                label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            row.child = label;
        } else {
            row.child = new St.Icon({
                gicon: new Gio.FileIcon({ file: Gio.File.new_for_path(entry.path) }),
                icon_size: 36,
                style_class: 'dynamic-island-clipboard-image',
            });
        }
        return row;
    }

    _recopy(entry) {
        if (!this._clipboard) return;
        if (entry.kind === 'text') {
            this._clipboard.set_text(St.ClipboardType.CLIPBOARD, entry.text);
        } else {
            const file = Gio.File.new_for_path(entry.path);
            file.load_bytes_async(null, (f, res) => {
                try {
                    const [bytes] = f.load_bytes_finish(res);
                    this._clipboard.set_content(St.ClipboardType.CLIPBOARD, 'image/png', bytes);
                } catch (e) {
                    /* ignore */
                }
            });
        }
    }
}
