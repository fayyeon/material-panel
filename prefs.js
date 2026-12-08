import GLib from 'gi://GLib';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';
import Adw from 'gi://Adw';

import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const SLIDER_ITEMS = [
    ['volume-output', 'Volume', 'audio-volume-high-symbolic'],
    ['microphone-input', 'Microphone volume', 'audio-input-microphone-symbolic'],
    ['brightness', 'Brightness', 'display-brightness-symbolic'],
];

const TILE_ITEMS = [
    ['camera-access', 'Camera access', 'camera-web-symbolic'],
    ['screen-sharing', 'Remote access', 'screen-shared-symbolic'],
    ['thunderbolt', 'Thunderbolt', 'thunderbolt-symbolic'],
    ['location', 'Location', 'mark-location-symbolic'],
    ['wifi', 'Wi-Fi', 'network-wireless-symbolic'],
    ['bluetooth', 'Bluetooth', 'bluetooth-active-symbolic'],
    ['power-mode', 'Power mode', 'power-profile-power-saver-symbolic'],
    ['night-light', 'Night Light', 'night-light-symbolic'],
    ['dark-style', 'Dark Style', 'weather-clear-night-symbolic'],
    ['dnd', 'Do Not Disturb', 'notifications-disabled-symbolic'],
    ['keyboard-backlight', 'Keyboard backlight', 'keyboard-brightness-symbolic'],
    ['airplane-mode', 'Airplane mode', 'airplane-mode-symbolic'],
    ['auto-rotate', 'Automatic screen rotation', 'rotation-locked-symbolic'],
    ['unsafe-mode', 'Unsafe mode', 'security-high-symbolic'],
    ['background-apps', 'Background apps', 'application-x-executable-symbolic'],
    ['wired-network', 'Wired network', 'network-wired-symbolic'],
    ['mobile-network', 'Mobile network', 'network-cellular-4g-symbolic'],
    ['vpn', 'VPN', 'network-vpn-symbolic'],
];

const SYSTEM_ITEMS = [
    ['battery', 'Battery', 'battery-level-100-symbolic'],
    ['screenshot', 'Screenshot', 'applets-screenshooter-symbolic'],
    ['settings', 'Settings', 'preferences-system-symbolic'],
    ['lock', 'Lock screen', 'system-lock-screen-symbolic'],
    ['power-menu', 'Power menu', 'system-shutdown-symbolic'],
];

const SECTION_ITEMS = [
    ['sliders', 'Sliders', 'audio-volume-high-symbolic'],
    ['tiles', 'Tiles', 'view-grid-symbolic'],
    ['system', 'Header controls', 'preferences-system-symbolic'],
];

const PLAYER_SECTION_ITEM = ['player', 'Material Player', 'multimedia-player-symbolic'];
const MATERIAL_PLAYER_UUID = 'material-player@fayyeon.github.io';
const BACKGROUND_MODES = ['material', 'black'];
const POWER_MENU_MODES = ['quick-settings', 'screen-center'];
const SLIDER_IDS = new Set(SLIDER_ITEMS.map(([id]) => id));

function readKnown(settings, key, defaults, category) {
    const items = new Map(defaults.map(([id, title, icon]) => [id, { title, icon }]));
    for (const entry of settings.get_strv(key)) {
        const [id, title, icon = '', itemCategory = ''] = entry.split('\t');
        const inferredCategory = itemCategory || (category === 'system'
            ? 'system'
            : SLIDER_IDS.has(id) ? 'slider' : 'tile');
        if (!id || !title || inferredCategory !== category)
            continue;
        const fallbackIcon = items.get(id)?.icon;
        items.set(id, {
            title,
            icon: fallbackIcon || icon || 'applications-system-symbolic',
        });
    }
    return items;
}

function itemOrder(settings, key, defaults, items) {
    const saved = settings.get_strv(key);
    const result = saved.length ? [...saved] : defaults.map(([id]) => id);
    for (const id of items.keys()) {
        if (!result.includes(id))
            result.push(id);
    }
    return result.filter(id => items.has(id));
}

function findHeaderBar(widget) {
    if (widget instanceof Adw.HeaderBar)
        return widget;
    for (let child = widget.get_first_child(); child; child = child.get_next_sibling()) {
        const found = findHeaderBar(child);
        if (found)
            return found;
    }
    return null;
}

function addAboutButton(window, applicationName, website) {
    const headerBar = findHeaderBar(window);
    if (!headerBar)
        return;
    const infoBtn = new Gtk.Button({
        icon_name: 'info-outline-symbolic',
        tooltip_text: `About ${applicationName}`,
    });
    infoBtn.connect('clicked', () => {
        const about = new Adw.AboutDialog({
            application_name: applicationName,
            developer_name: 'fayyeon',
            website,
            license_type: Gtk.License.GPL_3_0,
        });
        about.present(window);
    });
    headerBar.pack_start(infoBtn);
}

export default class MaterialPanelPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        addAboutButton(window, 'Material Panel', 'https://github.com/fayyeon/material-panel');
        this._settings = this.getSettings();
        const page = new Adw.PreferencesPage({
            title: 'Quick Settings',
            icon_name: 'preferences-system-symbolic',
        });
        window.add(page);

        const fontGroup = new Adw.PreferencesGroup({ title: 'Appearance' });
        page.add(fontGroup);

        const bgModel = new Gtk.StringList();
        bgModel.append('Material');
        bgModel.append('Black');

        const bgRow = new Adw.ComboRow({
            title: 'Background',
            model: bgModel,
        });
        fontGroup.add(bgRow);

        const syncBg = () => {
            const mode = this._settings.get_string('background-style');
            const idx = BACKGROUND_MODES.indexOf(mode);
            bgRow.selected = idx >= 0 ? idx : 1;
        };
        syncBg();
        bgRow.connect('notify::selected', () => {
            const mode = BACKGROUND_MODES[bgRow.selected] ?? 'black';
            if (this._settings.get_string('background-style') !== mode)
                this._settings.set_string('background-style', mode);
        });
        this._settings.connect('changed::background-style', syncBg);

        const powerMenuModel = new Gtk.StringList();
        powerMenuModel.append('On quick settings');
        powerMenuModel.append('Middle of the screen');

        const powerMenuRow = new Adw.ComboRow({
            title: 'Power menu position',
            model: powerMenuModel,
        });
        fontGroup.add(powerMenuRow);

        const syncPowerMenu = () => {
            const mode = this._settings.get_string('aosp-power-menu');
            const idx = POWER_MENU_MODES.indexOf(mode);
            powerMenuRow.selected = idx >= 0 ? idx : 0;
        };
        syncPowerMenu();
        powerMenuRow.connect('notify::selected', () => {
            const mode = POWER_MENU_MODES[powerMenuRow.selected] ?? 'quick-settings';
            if (this._settings.get_string('aosp-power-menu') !== mode)
                this._settings.set_string('aosp-power-menu', mode);
        });
        this._settings.connect('changed::aosp-power-menu', syncPowerMenu);

        const fontSwitch = new Adw.SwitchRow({
            title: 'Use Google Sans Flex for panel text',
        });
        fontGroup.add(fontSwitch);
        this._settings.bind(
            'use-google-sans', fontSwitch, 'active', Gio.SettingsBindFlags.DEFAULT
        );

        const reduceAnimSwitch = new Adw.SwitchRow({
            title: 'Reduce animation',
        });
        fontGroup.add(reduceAnimSwitch);
        this._settings.bind(
            'reduce-animation', reduceAnimSwitch, 'active', Gio.SettingsBindFlags.DEFAULT
        );

        const hintGroup = new Adw.PreferencesGroup();
        const hintLabel = new Gtk.Label({
            label: 'Show or hide the button or the slider using the toggle. Drag the row to rearrange button or slider position.',
            xalign: 0,
            wrap: true,
            css_classes: ['dim-label', 'caption'],
        });
        hintGroup.add(hintLabel);
        page.add(hintGroup);

        this._sectionGroup = new Adw.PreferencesGroup({ title: 'Section order' });
        page.add(this._sectionGroup);
        this._watchMaterialPlayer();
        this._renderSectionOrderGroup();

        this._systemGroup = new Adw.PreferencesGroup({ title: 'Header controls' });
        page.add(this._systemGroup);

        this._sliderGroup = new Adw.PreferencesGroup({ title: 'Sliders' });
        page.add(this._sliderGroup);

        const sliderThicknessGroup = new Adw.PreferencesGroup();
        page.add(sliderThicknessGroup);
        const thickSliderSwitch = new Adw.SwitchRow({
            title: 'Make slider thicker',
        });
        sliderThicknessGroup.add(thickSliderSwitch);
        this._settings.bind(
            'make-slider-thicker', thickSliderSwitch, 'active', Gio.SettingsBindFlags.DEFAULT
        );

        this._tileGroup = new Adw.PreferencesGroup({ title: 'Tiles' });
        page.add(this._tileGroup);

        this._renderGroup('system-order', SYSTEM_ITEMS, this._systemGroup, 'system');
        this._renderGroup('slider-order', SLIDER_ITEMS, this._sliderGroup, 'slider');
        this._renderGroup('tile-order', TILE_ITEMS, this._tileGroup, 'tile');
    }

    _watchMaterialPlayer() {
        try {
            this._shellSettings = new Gio.Settings({ schema_id: 'org.gnome.shell' });
            this._shellSettings.connect('changed::enabled-extensions', () => this._renderSectionOrderGroup());
            this._shellSettings.connect('changed::disable-user-extensions', () => this._renderSectionOrderGroup());

            const schemaDir = GLib.build_filenamev([
                GLib.get_user_data_dir(), 'gnome-shell', 'extensions', MATERIAL_PLAYER_UUID, 'schemas',
            ]);
            if (GLib.file_test(schemaDir, GLib.FileTest.IS_DIR)) {
                const source = Gio.SettingsSchemaSource.new_from_directory(
                    schemaDir, Gio.SettingsSchemaSource.get_default(), false
                );
                const schema = source.lookup('org.gnome.shell.extensions.material-player', true);
                if (schema) {
                    this._mpSettings = Gio.Settings.new_full(schema, null, null);
                    this._mpSettings.connect('changed::enable-panel', () => this._renderSectionOrderGroup());
                    this._mpSettings.connect('changed::panel-location', () => this._renderSectionOrderGroup());
                }
            }
        } catch (_error) {
            // Material Player may not be installed.
        }
    }

    _isMaterialPlayerInQuickSettings() {
        if (!this._shellSettings || !this._mpSettings)
            return false;
        if (this._shellSettings.get_boolean('disable-user-extensions'))
            return false;
        const enabled = this._shellSettings.get_strv('enabled-extensions');
        if (!enabled.includes(MATERIAL_PLAYER_UUID))
            return false;
        return this._mpSettings.get_boolean('enable-panel') &&
            this._mpSettings.get_string('panel-location') === 'quick-settings';
    }

    _renderSectionOrderGroup() {
        for (const row of this._sectionGroup._materialPanelRows ?? [])
            this._sectionGroup.remove(row);
        this._sectionGroup._materialPanelRows = [];

        const activeSections = this._isMaterialPlayerInQuickSettings()
            ? [SECTION_ITEMS[0], SECTION_ITEMS[1], PLAYER_SECTION_ITEM, SECTION_ITEMS[2]]
            : [...SECTION_ITEMS];

        const defaults = activeSections.map(([id]) => id);
        const saved = this._settings.get_strv('section-order');
        const order = saved.length ? [...saved] : [...defaults];
        for (const id of defaults) {
            if (!order.includes(id))
                order.push(id);
        }
        const meta = new Map(activeSections.map(([id, title, icon]) => [id, { title, icon }]));
        const validOrder = order.filter(id => meta.has(id));

        validOrder.forEach(id => {
            const item = meta.get(id);
            const row = new Adw.ActionRow({ title: item.title });
            row.add_prefix(new Gtk.Image({ icon_name: item.icon, pixel_size: 18 }));

            const dragHandle = new Gtk.Image({
                icon_name: 'list-drag-handle-symbolic',
                pixel_size: 16,
                tooltip_text: 'Drag to reorder section',
            });
            row.add_suffix(dragHandle);

            const dragSource = new Gtk.DragSource({ actions: Gdk.DragAction.MOVE });
            dragSource.connect('prepare', () => Gdk.ContentProvider.new_for_value(`section:${id}`));
            row.add_controller(dragSource);

            const dropTarget = Gtk.DropTarget.new(GObject.TYPE_STRING, Gdk.DragAction.MOVE);
            dropTarget.connect('drop', (_target, dragged) => {
                if (typeof dragged !== 'string' || !dragged.startsWith('section:'))
                    return false;
                const draggedId = dragged.slice('section:'.length);
                if (draggedId === id)
                    return false;
                const current = [...validOrder];
                const sourceIndex = current.indexOf(draggedId);
                const targetIndex = current.indexOf(id);
                if (sourceIndex < 0 || targetIndex < 0)
                    return false;
                current.splice(sourceIndex, 1);
                current.splice(targetIndex, 0, draggedId);
                this._settings.set_strv('section-order', current);
                this._renderSectionOrderGroup();
                return true;
            });
            row.add_controller(dropTarget);

            this._sectionGroup.add(row);
            this._sectionGroup._materialPanelRows.push(row);
        });
    }

    _renderGroup(orderKey, defaults, group, category) {
        for (const row of group._materialPanelRows ?? [])
            group.remove(row);
        group._materialPanelRows = [];

        const knownKey = category === 'system' ? 'known-system-items' : 'known-grid-items';
        const items = readKnown(this._settings, knownKey, defaults, category);
        const order = itemOrder(this._settings, orderKey, defaults, items);
        const hidden = new Set(this._settings.get_strv('hidden-items'));

        order.forEach(id => {
            const item = items.get(id);
            const row = new Adw.ActionRow({ title: item.title });
            const icon = new Gtk.Image({
                icon_name: item.icon,
                pixel_size: 18,
            });
            row.add_prefix(icon);

            if (id !== 'battery') {
                const dragHandle = new Gtk.Image({
                    icon_name: 'list-drag-handle-symbolic',
                    pixel_size: 16,
                    tooltip_text: 'Drag to reorder',
                });
                row.add_suffix(dragHandle);

                const dragSource = new Gtk.DragSource({ actions: Gdk.DragAction.MOVE });
                dragSource.connect('prepare', () => Gdk.ContentProvider.new_for_value(id));
                row.add_controller(dragSource);

                const dropTarget = Gtk.DropTarget.new(GObject.TYPE_STRING, Gdk.DragAction.MOVE);
                dropTarget.connect('drop', (_target, draggedId) => {
                    if (typeof draggedId !== 'string' || draggedId === id)
                        return false;

                    const current = [...order];
                    const sourceIndex = current.indexOf(draggedId);
                    const targetIndex = current.indexOf(id);
                    if (sourceIndex < 0 || targetIndex < 0)
                        return false;
                    current.splice(sourceIndex, 1);
                    current.splice(targetIndex, 0, draggedId);
                    this._settings.set_strv(orderKey, current);
                    this._renderGroup(orderKey, defaults, group, category);
                    return true;
                });
                row.add_controller(dropTarget);
            }

            const toggle = new Gtk.Switch({
                active: !hidden.has(id),
                valign: Gtk.Align.CENTER,
            });
            row.add_suffix(toggle);
            row.activatable_widget = toggle;
            toggle.connect('notify::active', () => {
                const current = new Set(this._settings.get_strv('hidden-items'));
                if (toggle.active)
                    current.delete(id);
                else
                    current.add(id);
                this._settings.set_strv('hidden-items', [...current]);
            });

            group.add(row);
            group._materialPanelRows.push(row);
        });
    }
}
