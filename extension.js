import Gio from 'gi://Gio';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import PangoCairo from 'gi://PangoCairo';
import PangoFc from 'gi://PangoFc';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as SystemActions from 'resource:///org/gnome/shell/misc/systemActions.js';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

const GRID_LABELS = {
    'volume-output': 'Volume',
    'microphone-input': 'Microphone volume',
    brightness: 'Brightness',
    'keyboard-brightness': 'Keyboard brightness',
    wifi: 'Wi-Fi',
    bluetooth: 'Bluetooth',
    'airplane-mode': 'Airplane mode',
    'power-mode': 'Power mode',
    'night-light': 'Night Light',
    'dark-style': 'Dark Style',
    dnd: 'Do Not Disturb',
    'auto-rotate': 'Automatic screen rotation',
    'keyboard-backlight': 'Keyboard backlight',
    'wired-network': 'Wired network',
    'mobile-network': 'Mobile network',
    vpn: 'VPN',
    location: 'Location',
    'camera-access': 'Camera access',
    'screen-sharing': 'Remote access',
    thunderbolt: 'Thunderbolt',
    'background-apps': 'Background apps',
    'unsafe-mode': 'Unsafe mode',
};

const SYSTEM_LABELS = {
    battery: 'Battery',
    screenshot: 'Screenshot',
    settings: 'Settings',
    lock: 'Lock screen',
    'power-menu': 'Power menu',
};

const DEFAULT_SYSTEM_ORDER = [
    'battery', 'screenshot', 'settings', 'lock', 'power-menu',
];

const CLASS_IDS = {
    OutputStreamSlider: 'volume-output',
    InputStreamSlider: 'microphone-input',
    BrightnessItem: 'brightness',
    NMWirelessToggle: 'wifi',
    BluetoothToggle: 'bluetooth',
    NMBluetoothToggle: 'bluetooth',
    RfkillToggle: 'airplane-mode',
    PowerProfilesToggle: 'power-mode',
    NightLightToggle: 'night-light',
    DarkModeToggle: 'dark-style',
    DoNotDisturbToggle: 'dnd',
    RotationToggle: 'auto-rotate',
    KeyboardBrightnessToggle: 'keyboard-backlight',
    NMWiredToggle: 'wired-network',
    NMModemToggle: 'mobile-network',
    NMVpnToggle: 'vpn',
    LocationToggle: 'location',
    CameraToggle: 'camera-access',
    RemoteAccessToggle: 'screen-sharing',
    ThunderboltToggle: 'thunderbolt',
    BackgroundAppsToggle: 'background-apps',
};

function slug(value) {
    return String(value ?? '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'quick-control';
}

function actorClass(actor) {
    return actor?.constructor?.name ?? '';
}

function actorIconName(actor) {
    return actor?._icon?.icon_name ??
        actor?._box?.get_first_child?.()?._icon?.icon_name ??
        actor?.icon_name ?? '';
}

function actorLabel(actor, id, labels) {
    if (labels[id])
        return labels[id];

    for (const value of [actor?.title, actor?.accessible_name,
    actor?._title?.text, actor?.slider?.accessible_name]) {
        if (typeof value === 'string' && value.trim())
            return value.trim();
    }

    const iconName = actor?._icon?.icon_name ?? actor?.icon_name;
    if (typeof iconName === 'string' && iconName)
        return iconName.replace(/-symbolic$/, '').replaceAll('-', ' ');

    return id.replace(/^[^-]+-/, '').replaceAll('-', ' ');
}

export default class MaterialPanelExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._settingsIds = [
            this._settings.connect('changed::section-order', () => this._scheduleSync()),
            this._settings.connect('changed::slider-order', () => this._scheduleSync()),
            this._settings.connect('changed::tile-order', () => this._scheduleSync()),
            this._settings.connect('changed::system-order', () => this._scheduleSync()),
            this._settings.connect('changed::hidden-items', () => this._scheduleSync()),
            this._settings.connect('changed::use-google-sans', () => this._syncFont()),
            this._settings.connect('changed::background-style', () => this._syncBackgroundStyle()),
            this._settings.connect('changed::make-slider-thicker', () => this._syncSliderMode()),
            this._settings.connect('changed::aosp-power-menu', () => this._syncPowerMenu()),
        ];

        this._menu = null;
        this._grid = null;
        this._systemItem = null;
        this._systemBox = null;
        this._systemActors = new Map();
        this._gridSignalIds = [];
        this._menuOpenSignalId = 0;
        this._gridWidthSignalId = 0;
        this._sliderStates = new Map();
        this._tileSubtitleStates = new Map();
        this._batteryPillState = null;
        this._powerMenuState = null;
        this._powerModal = null;
        this._topAnimSignals = new Map();
        this._syncSource = 0;
        this._discoverSource = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
            const quickSettings = Main.panel.statusArea.quickSettings;
            if (!quickSettings?.menu?._grid)
                return GLib.SOURCE_CONTINUE;

            this._menu = quickSettings.menu;
            this._grid = this._menu._grid;
            this._gridSignalIds.push(
                this._grid.connect('child-added', (_grid, child) => {
                    if (this._reorderingGrid)
                        return;
                    const id = this._idForGridActor(child);
                    if (id && this._settings?.get_strv('hidden-items').includes(id)) {
                        child.opacity = 0;
                        child.hide();
                    }
                    this._scheduleSync();
                }),
                this._grid.connect('child-removed', () => {
                    if (!this._reorderingGrid)
                        this._scheduleSync();
                })
            );
            this._menuOpenSignalId = this._menu.connect('open-state-changed', (_menu, open) => {
                if (open) {
                    const playerInBox = this._menu?.box?.get_children?.().find(actor =>
                        actor.has_style_class_name?.('material-player-card'));
                    if (playerInBox)
                        this._applyGridOrder(this._gridItemMap());

                    const animate = !this._settings?.get_boolean('reduce-animation') && this._grid;
                    if (animate) {
                        this._grid.remove_all_transitions();
                        this._grid.opacity = 0;
                        this._grid.translation_y = -14;
                        GLib.idle_add(GLib.PRIORITY_HIGH_IDLE, () => {
                            if (this._grid && this._menu?.isOpen) {
                                this._grid.ease({
                                    opacity: 255,
                                    translation_y: 0,
                                    duration: 240,
                                    mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
                                });
                            }
                            return GLib.SOURCE_REMOVE;
                        });
                    }
                } else if (this._grid) {
                    this._grid.remove_all_transitions();
                    this._grid.opacity = 255;
                    this._grid.translation_y = 0;
                }
            });
            this._menuBoxChildAddedId = this._menu.box.connect('child-added', (_box, child) => {
                if (!this._reorderingGrid && child.has_style_class_name?.('material-player-card'))
                    this._scheduleSync();
            });
            this._gridWidthSignalId = this._grid.connect('notify::width', () => {
                for (const state of this._sliderStates.values())
                    state.slider?.queue_repaint();
            });
            this._scheduleSync();
            this._discoverSource = 0;
            return GLib.SOURCE_REMOVE;
        });

        this._fontDirectory = Gio.File.new_for_path(
            GLib.build_filenamev([GLib.get_user_data_dir(), 'fonts', 'material-panel'])
        );
        this._fontFile = this._fontDirectory.get_child('GoogleSansFlex-VF.ttf');
        this._fontRefreshGeneration = 0;
        this._syncFont();
        this._initChromaLeon();
    }

    disable() {
        // This extension uses the 'unlock-dialog' session mode so Material Panel
        // remains active on the lock screen Quick Settings panel.
        this._cleanupChromaLeon();
        if (this._discoverSource) {
            GLib.source_remove(this._discoverSource);
            this._discoverSource = 0;
        }
        if (this._syncSource) {
            GLib.source_remove(this._syncSource);
            this._syncSource = 0;
        }

        for (const id of this._settingsIds ?? [])
            this._settings.disconnect(id);
        this._settingsIds = [];

        if (this._menuOpenSignalId && this._menu) {
            this._menu.disconnect(this._menuOpenSignalId);
            this._menuOpenSignalId = 0;
        }
        if (this._menuBoxChildAddedId && this._menu?.box) {
            this._menu.box.disconnect(this._menuBoxChildAddedId);
            this._menuBoxChildAddedId = 0;
        }
        if (this._gridWidthSignalId && this._grid) {
            this._grid.disconnect(this._gridWidthSignalId);
            this._gridWidthSignalId = 0;
        }
        if (this._grid) {
            for (const id of this._gridSignalIds)
                this._grid.disconnect(id);
            this._gridSignalIds = [];
            this._closePowerModal();
            this._restorePowerMenu();
            this._restoreSystemButtonAnimations();
            this._restoreSliderDecorations();
            if (this._grid) {
                this._grid.remove_all_transitions();
                this._grid.opacity = 255;
                this._grid.translation_y = 0;
            }
            this._restoreTileSubtitles();
            this._restoreBatteryPill();
            this._clearActorState();
            this._restoreSystemOrder();
            this._restoreGridOrder();
            this._syncFontStyle(false);
        }

        this._grid?.remove_style_class_name('material-panel-google-sans');
        this._grid?.remove_style_class_name('material-panel-aosp-sliders');
        this._grid?.remove_style_class_name('material-panel-thin-sliders');
        this._menu?.box?.remove_style_class_name('material-panel-bg-material');
        for (const actor of this._gridActors())
            actor.menu?.box?.remove_style_class_name('material-panel-google-sans');
        this._menu = null;
        this._grid = null;
        this._systemItem = null;
        this._systemBox = null;
        this._systemActors.clear();
        this._removeGoogleFont();
    }

    _initChromaLeon() {
        this._chromaThemeFile = null;
        this._chromaSignalIds = [];
        this._shellSignalIds = [];
        try {
            this._shellSettings = new Gio.Settings({ schema_id: 'org.gnome.shell' });
            this._shellSignalIds.push(
                this._shellSettings.connect('changed::enabled-extensions', () => this._syncChromaLeon()),
                this._shellSettings.connect('changed::disable-user-extensions', () => this._syncChromaLeon())
            );
        } catch (_error) {
            this._shellSettings = null;
        }
        this._syncChromaLeon();
    }

    _ensureChromaLeonSettings() {
        if (this._chromaSettings)
            return this._chromaSettings;
        const uuid = 'user-accent-colors@fabito02';
        for (const base of [GLib.get_user_data_dir(), '/usr/share', '/usr/local/share']) {
            const schemaDir = GLib.build_filenamev([base, 'gnome-shell', 'extensions', uuid, 'schemas']);
            if (!GLib.file_test(schemaDir, GLib.FileTest.IS_DIR))
                continue;
            try {
                const source = Gio.SettingsSchemaSource.new_from_directory(
                    schemaDir, Gio.SettingsSchemaSource.get_default(), false
                );
                const schema = source.lookup('org.gnome.shell.extensions.chromaleon', true);
                if (schema) {
                    this._chromaSettings = Gio.Settings.new_full(schema, null, null);
                    this._chromaSignalIds.push(
                        this._chromaSettings.connect('changed::accent-color', () => this._syncChromaLeon()),
                        this._chromaSettings.connect('changed::gnome-colors', () => this._syncChromaLeon())
                    );
                    return this._chromaSettings;
                }
            } catch (_error) {
                // Ignore invalid schema directory.
            }
        }
        return null;
    }

    _isChromaLeonActive() {
        if (!this._shellSettings || this._shellSettings.get_boolean('disable-user-extensions'))
            return false;
        const enabled = this._shellSettings.get_strv('enabled-extensions');
        return enabled.includes('user-accent-colors@fabito02');
    }

    _parseHexColor(hex) {
        const match = /^#?([0-9a-f]{6})$/i.exec((hex ?? '').trim());
        if (!match)
            return null;
        const num = parseInt(match[1], 16);
        return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
    }

    _mixRgb(c1, c2, amount) {
        const r = Math.round(c1.r * (1 - amount) + c2.r * amount);
        const g = Math.round(c1.g * (1 - amount) + c2.g * amount);
        const b = Math.round(c1.b * (1 - amount) + c2.b * amount);
        return `rgb(${r}, ${g}, ${b})`;
    }

    _unloadChromaTheme() {
        if (!this._chromaThemeFile)
            return;
        try {
            St.ThemeContext.get_for_stage(global.stage)?.get_theme()?.unload_stylesheet(this._chromaThemeFile);
        } catch (_error) {
            // Theme may already be unloaded.
        }
        this._chromaThemeFile = null;
    }

    _syncChromaLeon() {
        const active = this._isChromaLeonActive();
        const chroma = active ? this._ensureChromaLeonSettings() : null;
        if (!active || !chroma || chroma.get_boolean('gnome-colors')) {
            this._unloadChromaTheme();
            for (const state of this._sliderStates?.values() ?? [])
                state.slider?.queue_repaint();
            return;
        }

        const rgb = this._parseHexColor(chroma.get_string('accent-color'));
        if (!rgb) {
            this._unloadChromaTheme();
            return;
        }

        const accentPastel = this._mixRgb(rgb, { r: 255, g: 255, b: 255 }, 0.68);
        const accentHover = this._mixRgb(rgb, { r: 255, g: 255, b: 255 }, 0.76);
        const materialBg = this._mixRgb(rgb, { r: 22, g: 22, b: 26 }, 0.86);
        const materialSurface = this._mixRgb(rgb, { r: 43, g: 43, b: 50 }, 0.82);
        const materialHover = this._mixRgb(rgb, { r: 54, g: 54, b: 62 }, 0.78);

        const css = `
.quick-settings .quick-toggle:checked,
.quick-settings .quick-toggle-has-menu:checked,
.quick-settings .quick-settings-system-item > StBoxLayout > .icon-button.material-panel-power-btn,
.quick-settings-grid.material-panel-aosp-sliders .quick-slider .icon-button,
.material-panel-power-circle.power-off,
.popup-menu-content.quick-settings.material-panel-bg-material .quick-toggle:checked,
.popup-menu-content.quick-settings.material-panel-bg-material .quick-toggle-has-menu:checked,
.popup-menu-content.quick-settings.material-panel-bg-material .quick-settings-system-item > StBoxLayout > .icon-button.material-panel-power-btn,
.material-panel-power-card.material-panel-bg-material .material-panel-power-circle.power-off {
  background-color: ${accentPastel} !important;
}
.quick-settings .quick-settings-system-item > StBoxLayout > .icon-button.material-panel-power-btn:hover,
.quick-settings-grid.material-panel-aosp-sliders .quick-slider .icon-button:hover,
.material-panel-power-circle.power-off:hover,
.material-panel-power-card.material-panel-bg-material .material-panel-power-circle.power-off:hover {
  background-color: ${accentHover} !important;
}
.quick-settings-grid.material-panel-aosp-sliders .quick-slider .slider {
  color: ${accentPastel} !important;
}
.popup-menu-content.quick-settings.material-panel-bg-material,
.material-panel-power-card.material-panel-bg-material {
  background-color: ${materialBg} !important;
  border-color: ${materialBg} !important;
}
.popup-menu-content.quick-settings.material-panel-bg-material .quick-toggle,
.popup-menu-content.quick-settings.material-panel-bg-material .quick-toggle-has-menu,
.popup-menu-content.quick-settings.material-panel-bg-material .quick-settings-system-item > StBoxLayout > .icon-button,
.popup-menu-content.quick-settings.material-panel-bg-material .quick-settings-system-item .power-item,
.material-panel-power-card.material-panel-bg-material .material-panel-power-circle {
  background-color: ${materialSurface} !important;
}
.popup-menu-content.quick-settings.material-panel-bg-material .quick-toggle:hover,
.popup-menu-content.quick-settings.material-panel-bg-material .quick-toggle-has-menu:hover,
.popup-menu-content.quick-settings.material-panel-bg-material .quick-settings-system-item > StBoxLayout > .icon-button:hover,
.popup-menu-content.quick-settings.material-panel-bg-material .quick-settings-system-item .power-item:hover,
.material-panel-power-card.material-panel-bg-material .material-panel-power-circle:hover {
  background-color: ${materialHover} !important;
}
`;

        try {
            const cacheDir = Gio.File.new_for_path(
                GLib.build_filenamev([GLib.get_user_cache_dir(), 'material-panel'])
            );
            if (!cacheDir.query_exists(null))
                cacheDir.make_directory_with_parents(null);
            const file = cacheDir.get_child('chromaleon.css');
            file.replace_contents(css, null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, null);

            this._unloadChromaTheme();
            St.ThemeContext.get_for_stage(global.stage)?.get_theme()?.load_stylesheet(file);
            this._chromaThemeFile = file;
            for (const state of this._sliderStates?.values() ?? [])
                state.slider?.queue_repaint();
        } catch (error) {
            logError(error, 'Material Panel: failed to apply ChromaLeon theme');
        }
    }

    _cleanupChromaLeon() {
        this._unloadChromaTheme();
        for (const id of this._chromaSignalIds ?? []) {
            try {
                this._chromaSettings?.disconnect(id);
            } catch (_error) {
                // Ignore.
            }
        }
        this._chromaSignalIds = [];
        this._chromaSettings = null;
        for (const id of this._shellSignalIds ?? []) {
            try {
                this._shellSettings?.disconnect(id);
            } catch (_error) {
                // Ignore.
            }
        }
        this._shellSignalIds = [];
        this._shellSettings = null;
    }

    _scheduleSync() {
        if (this._syncSource || !this._grid)
            return;

        this._syncSource = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._syncSource = 0;
            this._syncActors();
            return GLib.SOURCE_REMOVE;
        });
    }

    _gridActors() {
        return this._grid.get_children().filter(actor => {
            const style = actor.get_style_class_name?.() ?? '';
            return style.length > 0;
        });
    }

    _idForGridActor(actor) {
        if (actor.has_style_class_name('quick-settings-system-item')) {
            this._systemItem = actor;
            return 'system-controls';
        }

        const name = actorClass(actor);
        if (CLASS_IDS[name])
            return CLASS_IDS[name];

        const title = actor.title ?? actor._title?.text ?? actor.accessible_name ?? '';
        const iconName = actor._icon?.icon_name ?? actor.icon_name ?? '';
        if (/quick-slider/.test(actor.get_style_class_name?.() ?? '')) {
            if (/input|microphone/i.test(`${title} ${iconName}`))
                return 'microphone-input';
            if (/brightness/i.test(`${title} ${iconName}`))
                return 'brightness';
            if (/volume|audio/i.test(`${title} ${iconName}`))
                return 'volume-output';
        }

        return `custom-${slug(name)}-${slug(title || iconName)}`;
    }

    _idForSystemActor(actor) {
        const name = actorClass(actor);
        const classId = ({
            PowerToggle: 'battery',
            ScreenshotItem: 'screenshot',
            SettingsItem: 'settings',
            LockItem: 'lock',
            ShutdownItem: 'power-menu',
        })[name];
        if (classId)
            return classId;

        if (actor.has_style_class_name?.('power-item'))
            return 'battery';

        const iconName = actor.icon_name ?? actor.child?.icon_name ?? '';
        if (iconName === 'screenshooter-symbolic')
            return 'screenshot';
        if (iconName === 'system-lock-screen-symbolic')
            return 'lock';
        if (iconName === 'system-shutdown-symbolic')
            return 'power-menu';

        const accessibleName = actor.accessible_name ?? '';
        if (/screenshot/i.test(accessibleName))
            return 'screenshot';
        if (/settings/i.test(accessibleName))
            return 'settings';
        if (/lock/i.test(accessibleName))
            return 'lock';
        if (/power|shutdown/i.test(accessibleName))
            return 'power-menu';
        if (this._systemBox) {
            const children = this._systemBox.get_children();
            const index = children.indexOf(actor);
            return ({
                0: 'battery', 2: 'screenshot', 3: 'settings',
                5: 'lock', 6: 'power-menu'
            })[index] ?? null;
        }
        return null;
    }

    _actorsById(actors, idFunc) {
        const result = new Map();
        const counts = new Map();
        for (const actor of actors) {
            let id = idFunc.call(this, actor);
            if (!id)
                continue;
            const count = counts.get(id) ?? 0;
            counts.set(id, count + 1);
            if (count > 0)
                id = `${id}-${count + 1}`;
            result.set(id, actor);
        }
        return result;
    }

    _gridItemMap() {
        const quickSettings = Main.panel.statusArea.quickSettings;
        const actors = this._gridActors();
        this._systemItem = quickSettings?._system?._systemItem ??
            actors.find(actor => actor.has_style_class_name('quick-settings-system-item')) ?? null;
        this._systemBox = this._systemItem?.child ?? this._systemItem?.get_child?.() ?? null;
        const gridItems = actors.filter(
            actor => !actor.has_style_class_name('quick-settings-system-item'));
        return this._actorsById(gridItems, this._idForGridActor);
    }

    _systemItemMap() {
        const map = new Map();
        const children = this._systemBox?.get_children?.() ?? [];
        for (const actor of children) {
            const id = this._idForSystemActor(actor);
            if (!id)
                continue;
            map.set(id, actor);
            this._systemActors.set(id, actor);
        }
        for (const [id, actor] of this._systemActors) {
            if (!map.has(id))
                map.set(id, actor);
        }
        return map;
    }

    _syncActors() {
        if (!this._grid)
            return;

        const gridItems = this._gridItemMap();
        const systemItems = this._systemItemMap();
        this._captureSystemBaseline(systemItems);
        this._migrateGridOrder(gridItems);
        this._rememberItems('known-grid-items', gridItems, GRID_LABELS);
        this._rememberItems('known-system-items', systemItems, SYSTEM_LABELS);
        this._syncSliderMode(gridItems);
        this._syncTileSubtitles(gridItems);
        this._applyHidden([...gridItems, ...systemItems]);
        this._applyGridOrder(gridItems);
        this._applySystemOrder(systemItems);

        this._syncBatteryPill(systemItems);
        this._syncPowerMenu(systemItems);
        this._syncSystemButtonAnimations(systemItems);
        this._syncBackgroundStyle();
        this._syncFontStyle(this._settings.get_boolean('use-google-sans'));
    }

    _syncBackgroundStyle() {
        if (!this._menu?.box || !this._settings)
            return;
        if (this._settings.get_string('background-style') === 'material')
            this._menu.box.add_style_class_name('material-panel-bg-material');
        else
            this._menu.box.remove_style_class_name('material-panel-bg-material');
    }

    _applyFontToLabels(actor, enabled) {
        if (!actor)
            return;
        if (actor instanceof St.Label) {
            const current = actor.style ?? '';
            const cleaned = current.replace(/font-family\s*:[^;]*;?/gi, '').trim();
            const next = enabled
                ? `${cleaned ? `${cleaned} ` : ''}font-family: "Google Sans Flex";`
                : cleaned;
            if (current !== next)
                actor.style = next || null;
            actor.queue_relayout();
        }
        for (const child of actor.get_children?.() ?? [])
            this._applyFontToLabels(child, enabled);
    }

    _syncFontStyle(useGoogleSans) {
        if (!this._grid)
            return;
        if (useGoogleSans)
            this._grid.add_style_class_name('material-panel-google-sans');
        else
            this._grid.remove_style_class_name('material-panel-google-sans');
        this._applyFontToLabels(this._grid, useGoogleSans);
        for (const actor of this._gridActors()) {
            if (useGoogleSans)
                actor.menu?.box?.add_style_class_name('material-panel-google-sans');
            else
                actor.menu?.box?.remove_style_class_name('material-panel-google-sans');
            if (actor.menu?.box)
                this._applyFontToLabels(actor.menu.box, useGoogleSans);
        }
    }

    _syncBatteryPill(systemItems) {
        const battery = systemItems.get('battery');
        if (!battery)
            return;
        if (!this._batteryPillState) {
            this._batteryPillState = {
                actor: battery,
                xExpand: battery.x_expand,
                xAlign: battery.x_align,
            };
        }
        battery.x_expand = false;
        battery.x_align = Clutter.ActorAlign.START;
        battery.y_align = Clutter.ActorAlign.CENTER;
    }

    _restoreBatteryPill() {
        if (!this._batteryPillState)
            return;
        const { actor, xExpand, xAlign } = this._batteryPillState;
        try {
            actor.x_expand = xExpand;
            actor.x_align = xAlign;
            actor.y_align = Clutter.ActorAlign.FILL;
        } catch (_error) {
            // Actor may have been destroyed during teardown.
        }
        this._batteryPillState = null;
    }

    _createAospPowerGrid(inline, onAction) {
        const systemActions = SystemActions.getDefault();
        const actions = [
            {
                label: 'Suspend',
                icon: 'weather-clear-night-symbolic',
                can: systemActions.can_suspend,
                run: () => systemActions.activateSuspend(),
                isPowerOff: false,
            },
            {
                label: 'Log Out',
                icon: 'system-log-out-symbolic',
                can: systemActions.can_logout,
                run: () => systemActions.activateLogout(),
                isPowerOff: false,
            },
            {
                label: 'Restart',
                icon: 'system-reboot-symbolic',
                can: systemActions.can_restart,
                run: () => systemActions.activateRestart(),
                isPowerOff: false,
            },
            {
                label: 'Power Off',
                icon: 'system-shutdown-symbolic',
                can: systemActions.can_power_off,
                run: () => systemActions.activatePowerOff(),
                isPowerOff: true,
            },
        ];

        const gridLayout = new Clutter.GridLayout({
            column_homogeneous: true,
            row_homogeneous: true,
            row_spacing: 20,
            column_spacing: 24,
        });
        const grid = new St.Widget({
            style_class: inline
                ? 'material-panel-power-grid inline'
                : 'material-panel-power-grid',
            layout_manager: gridLayout,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });

        let col = 0;
        let row = 0;
        for (const item of actions) {
            if (!item.can)
                continue;
            const colBox = new St.BoxLayout({
                style_class: 'material-panel-power-action',
                orientation: Clutter.Orientation.VERTICAL,
                x_align: Clutter.ActorAlign.CENTER,
            });
            const circleBtn = new St.Button({
                style_class: item.isPowerOff
                    ? 'material-panel-power-circle power-off'
                    : 'material-panel-power-circle',
                child: new St.Icon({ icon_name: item.icon }),
                can_focus: true,
                x_align: Clutter.ActorAlign.CENTER,
            });
            circleBtn.connect('clicked', () => {
                onAction?.();
                item.run();
            });
            const label = new St.Label({
                style_class: 'material-panel-power-label',
                text: item.label,
                x_align: Clutter.ActorAlign.CENTER,
            });
            colBox.add_child(circleBtn);
            colBox.add_child(label);
            gridLayout.attach(colBox, col, row, 1, 1);
            col++;
            if (col >= 2) {
                col = 0;
                row++;
            }
        }
        return grid;
    }

    _syncPowerMenu(systemItems = this._systemItemMap()) {
        this._restorePowerMenu();
        const rawMode = this._settings?.get_string('aosp-power-menu') ?? 'quick-settings';
        const mode = rawMode === 'screen-center' ? 'screen-center' : 'quick-settings';

        const powerBtn = systemItems.get('power-menu');
        if (!powerBtn)
            return;

        if (mode === 'quick-settings') {
            const openPanelPower = () => {
                if (powerBtn.menu?.isOpen)
                    powerBtn.menu.close();
                this._openPowerModal(true);
            };
            const clickId = powerBtn.connect('button-press-event', () => {
                openPanelPower();
                return Clutter.EVENT_STOP;
            });
            const menuOpenId = powerBtn.menu?.connect('open-state-changed', (_m, open) => {
                if (open)
                    openPanelPower();
            }) ?? 0;
            const qsCloseId = this._menu?.connect('open-state-changed', (_m, open) => {
                if (!open)
                    this._closePowerModal();
            }) ?? 0;

            this._powerMenuState = {
                mode,
                powerBtn,
                clickId,
                menuOpenId,
                qsCloseId,
            };
        } else if (mode === 'screen-center') {
            const openModal = () => {
                if (powerBtn.menu?.isOpen)
                    powerBtn.menu.close();
                this._menu?.close();
                this._openPowerModal(false);
            };
            const clickId = powerBtn.connect('button-press-event', () => {
                openModal();
                return Clutter.EVENT_STOP;
            });
            const menuOpenId = powerBtn.menu?.connect('open-state-changed', (_m, open) => {
                if (open)
                    openModal();
            }) ?? 0;
            this._powerMenuState = {
                mode,
                powerBtn,
                clickId,
                menuOpenId,
            };
        }
    }

    _restorePowerMenu() {
        if (!this._powerMenuState)
            return;
        const st = this._powerMenuState;
        try {
            if (st.clickId)
                st.powerBtn.disconnect(st.clickId);
            if (st.menuOpenId && st.powerBtn.menu)
                st.powerBtn.menu.disconnect(st.menuOpenId);
            if (st.qsCloseId && this._menu)
                this._menu.disconnect(st.qsCloseId);
        } catch (_error) {
            // Actor may have been destroyed during teardown.
        }
        this._powerMenuState = null;
    }

    _openPowerModal(overPanel = false) {
        this._closePowerModal();
        const backdrop = new St.Widget({
            style_class: overPanel
                ? 'material-panel-power-backdrop panel-overlay'
                : 'material-panel-power-backdrop',
            layout_manager: new Clutter.BinLayout(),
            reactive: true,
            x_expand: true,
            y_expand: true,
        });

        if (overPanel && this._menu?.box) {
            const [px, py] = this._menu.box.get_transformed_position();
            const [pw, ph] = this._menu.box.get_transformed_size();
            backdrop.set_position(Math.round(px), Math.round(py));
            backdrop.set_size(Math.round(pw), Math.round(ph));
        } else {
            const monitor = Main.layoutManager.primaryMonitor;
            backdrop.set_position(monitor.x, monitor.y);
            backdrop.set_size(monitor.width, monitor.height);
        }

        const card = new St.Bin({
            style_class: 'material-panel-power-card',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
            reactive: true,
        });
        if (this._settings?.get_boolean('use-google-sans'))
            card.add_style_class_name('material-panel-google-sans');
        if (this._settings?.get_string('background-style') === 'material')
            card.add_style_class_name('material-panel-bg-material');

        const grid = this._createAospPowerGrid(false, () => {
            this._closePowerModal();
            if (overPanel)
                this._menu?.close();
        });
        card.set_child(grid);
        if (this._settings?.get_boolean('use-google-sans'))
            this._applyFontToLabels(card, true);

        backdrop.add_child(card);
        backdrop.connect('button-press-event', (_a, event) => {
            const [x, y] = event.get_coords();
            const [cx, cy] = card.get_transformed_position();
            const [cw, ch] = card.get_transformed_size();
            if (x < cx || x > cx + cw || y < cy || y > cy + ch) {
                this._closePowerModal();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
        backdrop.connect('key-press-event', (_a, event) => {
            if (event.get_key_symbol() === Clutter.KEY_Escape) {
                this._closePowerModal();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });

        this._openPowerModalAnimatedSetup(backdrop, card);
        Main.uiGroup.add_child(backdrop);
        const modalGrab = Main.pushModal(backdrop);
        let animIdle = 0;
        if (!this._settings?.get_boolean('reduce-animation')) {
            animIdle = GLib.idle_add(GLib.PRIORITY_HIGH_IDLE, () => {
                if (this._powerModal?.backdrop === backdrop) {
                    this._powerModal.animIdle = 0;
                    backdrop.ease({
                        opacity: 255,
                        duration: 200,
                        mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
                    });
                    card.ease({
                        opacity: 255,
                        translation_y: 0,
                        duration: 240,
                        mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
                    });
                }
                return GLib.SOURCE_REMOVE;
            });
        }
            this._powerModal = { backdrop, modalGrab, animIdle };
        }

        _syncSystemButtonAnimations(systemItems = this._systemItemMap()) {
            for (const id of ['screenshot', 'settings', 'lock', 'power-menu']) {
                const btn = systemItems.get(id);
                if (!btn || this._topAnimSignals.has(btn))
                    continue;
                const pressId = btn.connect('button-press-event', () => {
                    if (!this._settings?.get_boolean('reduce-animation')) {
                            btn.set_pivot_point(0.5, 0.5);
                            btn.set_scale(0.88, 0.88);
                            btn.ease({
                                scale_x: 1,
                                scale_y: 1,
                                duration: 180,
                                mode: Clutter.AnimationMode.EASE_OUT_BACK,
                            });
                        }
                        return Clutter.EVENT_PROPAGATE;
                    });
                this._topAnimSignals.set(btn, pressId);
            }
        }

        _restoreSystemButtonAnimations() {
            for (const [btn, pressId] of this._topAnimSignals) {
                try {
                    btn.disconnect(pressId);
                    btn.set_scale(1, 1);
                } catch (_error) {
                    // Actor may have been destroyed during teardown.
                }
            }
            this._topAnimSignals.clear();
        }

        _openPowerModalAnimatedSetup(backdrop, card) {
            if (this._settings?.get_boolean('reduce-animation'))
                return;
            backdrop.opacity = 0;
            card.opacity = 0;
            card.translation_y = -14;
        }

        _closePowerModal() {
            if (!this._powerModal)
                return;
            const { backdrop, modalGrab, animIdle } = this._powerModal;
            this._powerModal = null;
            if (animIdle)
                GLib.source_remove(animIdle);
            try {
                if (modalGrab)
                    Main.popModal(modalGrab);
            } catch (_error) {
                // Modal may already be popped.
            }
            if (backdrop.get_parent())
                backdrop.get_parent().remove_child(backdrop);
            backdrop.destroy();
        }

        _rememberItems(key, items, labels) {
            const values = [];
            for (const [id, actor] of items) {
                if (id === 'system-controls')
                    continue;
                const label = actorLabel(actor, id, labels).replace(/[\t\n|]/g, ' ').trim();
                const iconName = actorIconName(actor).replace(/[\t\n|]/g, ' ');
                const category = key === 'known-system-items'
                    ? 'system'
                    : (actor.has_style_class_name('quick-slider') ? 'slider' : 'tile');
                values.push(`${id}\t${label}\t${iconName}\t${category}`);
            }

            const oldValues = this._settings.get_strv(key);
            if (values.length !== oldValues.length || values.some((v, i) => v !== oldValues[i]))
                this._settings.set_strv(key, values);
        }

        _migrateGridOrder(items) {
            const sliderOrder = this._settings.get_strv('slider-order');
            const tileOrder = this._settings.get_strv('tile-order');
            const previousOrder = this._settings.get_strv('grid-order');
            if (sliderOrder.length || tileOrder.length || !previousOrder.length)
                return;

            const sliders = [];
            const tiles = [];
            for (const id of previousOrder) {
                const actor = items.get(id);
                if (actor?.has_style_class_name('quick-slider'))
                    sliders.push(id);
                else if (actor)
                    tiles.push(id);
            }
            if (sliders.length)
                this._settings.set_strv('slider-order', sliders);
            if (tiles.length)
                this._settings.set_strv('tile-order', tiles);
        }

        _syncTileSubtitles(items) {
            const special = new Set(['wifi', 'bluetooth', 'power-mode']);
            for (const [id, actor] of items) {
                if (actor.has_style_class_name('quick-slider') ||
                    (!actor.has_style_class_name('quick-toggle') &&
                        !actor.has_style_class_name('quick-toggle-has-menu')))
                    continue;

                const hasTitle = Boolean((actor.title || actor._title?.text || '').trim());
                const hasIcon = Boolean(actorIconName(actor));
                if (!hasTitle && !hasIcon) {
                    if (!actor._mpEmptyGuardId) {
                        actor._mpEmptyGuardId = actor.connect('show', () => {
                            const t = Boolean((actor.title || actor._title?.text || '').trim());
                            const ic = Boolean(actorIconName(actor));
                            if (!t && !ic)
                                actor.hide();
                        });
                    }
                    if (actor.visible)
                        actor.hide();
                    continue;
                }
                if (actor._mpEmptyGuardId) {
                    actor.disconnect(actor._mpEmptyGuardId);
                    actor._mpEmptyGuardId = 0;
                }

                let state = this._tileSubtitleStates.get(actor);
                if (!state) {
                    state = {
                        id,
                        nativeSubtitle: actor.subtitle ?? '',
                        writing: false,
                        subtitleSignal: 0,
                        checkedSignal: 0,
                    };
                    state.subtitleSignal = actor.connect('notify::subtitle', () => {
                        if (!state.writing)
                            state.nativeSubtitle = actor.subtitle ?? '';
                        this._applyTileSubtitle(actor, state, special);
                    });
                    state.checkedSignal = actor.connect('notify::checked', () =>
                        this._applyTileSubtitle(actor, state, special));
                    this._tileSubtitleStates.set(actor, state);
                } else {
                    state.id = id;
                }
                this._applyTileSubtitle(actor, state, special);
            }
        }

        _applyTileSubtitle(actor, state, special) {
            if (typeof actor.checked !== 'boolean')
                return;
            const isSpecial = special.has(state.id) || state.id.startsWith('bluetooth-');
            const subtitle = actor.checked
                ? (isSpecial && state.nativeSubtitle ? state.nativeSubtitle : 'On')
                : 'Off';
            if ((actor.subtitle ?? '') === subtitle)
                return;
            state.writing = true;
            actor.subtitle = subtitle;
            state.writing = false;
        }

        _restoreTileSubtitles() {
            for (const [actor, state] of this._tileSubtitleStates) {
                try {
                    actor.disconnect(state.subtitleSignal);
                    actor.disconnect(state.checkedSignal);
                    actor.subtitle = state.nativeSubtitle;
                } catch (_error) {
                    // A tile can be removed by another extension during teardown.
                }
            }
            this._tileSubtitleStates.clear();
        }

        _syncSliderMode(items = this._gridItemMap()) {
            if (!this._settings)
                return;
            this._grid?.add_style_class_name('material-panel-aosp-sliders');
            if (this._settings.get_boolean('make-slider-thicker'))
                this._grid?.remove_style_class_name('material-panel-thin-sliders');
            else
                this._grid?.add_style_class_name('material-panel-thin-sliders');
            this._installSliderDecorations(items);
            for (const state of this._sliderStates.values())
                state.slider?.queue_repaint();
        }

        _installSliderDecorations(items) {
            for (const [id, actor] of items) {
                if (!actor.has_style_class_name('quick-slider') || this._sliderStates.has(actor))
                    continue;

                const slider = actor.slider;
                if (!slider)
                    continue;

                const iconButton = actor._iconButton ?? null;
                const iconWasVisible = iconButton?.visible ?? false;
                let iconShowId = 0;
                if (iconButton) {
                    iconButton.hide();
                    iconShowId = iconButton.connect('show', () => iconButton.hide());
                }

                const repaintId = slider.connect_after('repaint', (area) =>
                    this._drawAospSlider(area, id));
                this._sliderStates.set(actor, {
                    actor,
                    slider,
                    repaintId,
                    iconButton,
                    iconWasVisible,
                    iconShowId,
                });
                slider.queue_repaint();
            }
        }

        _drawRoundedPill(cr, x, y, w, h) {
            const r = Math.min(h / 2, w / 2);
            cr.newSubPath();
            cr.arc(x + w - r, y + r, r, -Math.PI / 2, Math.PI / 2);
            cr.arc(x + r, y + r, r, Math.PI / 2, (3 * Math.PI) / 2);
            cr.closePath();
        }

        _drawSliderIcon(cr, cx, cy, id, fraction) {
            cr.save();
            cr.setSourceRGBA(0.125, 0.125, 0.165, 0.95);
            cr.setLineCap(1);
            cr.setLineJoin(1);

            if (id === 'brightness' || id === 'keyboard-brightness') {
                const coreR = 2.8 + fraction * 1.4;
                const innerR = coreR + 1.8;
                const outerR = innerR + 1.6 + fraction * 1.8;
                cr.arc(cx, cy, coreR, 0, Math.PI * 2);
                cr.fill();
                cr.setLineWidth(1.6);
                for (let i = 0; i < 8; i++) {
                    const angle = (i * Math.PI) / 4;
                    cr.moveTo(cx + Math.cos(angle) * innerR, cy + Math.sin(angle) * innerR);
                    cr.lineTo(cx + Math.cos(angle) * outerR, cy + Math.sin(angle) * outerR);
                }
                cr.stroke();
            } else {
                // Speaker body
                cr.moveTo(cx - 5.5, cy - 2.2);
                cr.lineTo(cx - 2.8, cy - 2.2);
                cr.lineTo(cx + 0.5, cy - 5.0);
                cr.lineTo(cx + 0.5, cy + 5.0);
                cr.lineTo(cx - 2.8, cy + 2.2);
                cr.lineTo(cx - 5.5, cy + 2.2);
                cr.closePath();
                cr.fill();

                cr.setLineWidth(1.5);
                if (fraction <= 0.01) {
                    cr.moveTo(cx + 2.5, cy - 2.5);
                    cr.lineTo(cx + 6.5, cy + 2.5);
                    cr.moveTo(cx + 6.5, cy - 2.5);
                    cr.lineTo(cx + 2.5, cy + 2.5);
                    cr.stroke();
                } else {
                    const waves = fraction > 0.7 ? 3 : (fraction > 0.35 ? 2 : 1);
                    for (let w = 1; w <= waves; w++) {
                        const r = 1.6 + w * 2.1;
                        cr.newSubPath();
                        cr.arc(cx + 0.8, cy, r, -Math.PI / 3.2, Math.PI / 3.2);
                    }
                    cr.stroke();
                }
            }
            cr.restore();
        }

        _drawAospSlider(slider, id) {
            const cr = slider.get_context();
            const [width, height] = slider.get_surface_size();
            if (width <= 0 || height <= 0) {
                cr.$dispose();
                return;
            }

            const maxVal = slider._maxValue ?? slider.maximum_value ?? 1.0;
            const rawVal = slider.value ?? 0;
            const fraction = Math.clamp(rawVal / maxVal, 0, 1);
            const isOverdrive = maxVal > 1.0 && rawVal > 1.001;

            const rtl = slider.get_text_direction() === Clutter.TextDirection.RTL;
            const thick = this._settings?.get_boolean('make-slider-thicker') ?? true;
            const pillH = Math.min(thick ? 38 : 28, height);
            const pillY = (height - pillH) / 2;
            const fillW = Math.max(pillH, width * fraction);
            const fillX = rtl ? width - fillW : 0;

            const trackH = 4;
            const trackY = (height - trackH) / 2;
            cr.setSourceRGBA(0.71, 0.71, 0.76, 0.45);
            this._drawRoundedPill(cr, 0, trackY, width, trackH);
            cr.fill();

            if (isOverdrive) {
                cr.setSourceRGBA(0.95, 0.43, 0.42, 1.0);
            } else {
                const themeColor = slider.get_theme_node().get_foreground_color();
                cr.setSourceRGBA(
                    themeColor.red / 255,
                    themeColor.green / 255,
                    themeColor.blue / 255,
                    themeColor.alpha / 255
                );
            }
            this._drawRoundedPill(cr, fillX, pillY, fillW, pillH);
            cr.fill();

            const iconCx = thick
                ? (rtl ? fillX + 19 : fillX + fillW - 19)
                : (rtl ? fillX + fillW - 15 : fillX + 15);
            this._drawSliderIcon(cr, iconCx, height / 2, id, fraction);

            cr.$dispose();
        }

        _restoreSliderDecorations() {
            for (const state of this._sliderStates.values()) {
                const { slider, repaintId, iconButton, iconWasVisible, iconShowId } = state;
                try {
                    if (iconShowId && iconButton)
                        iconButton.disconnect(iconShowId);
                    if (iconButton && iconWasVisible)
                        iconButton.show();
                    if (repaintId)
                        slider.disconnect(repaintId);
                    slider.queue_repaint();
                } catch (_error) {
                    // Slider may have been destroyed during teardown.
                }
            }
            this._sliderStates.clear();
        }

        _applyHidden(items) {
            this._actorStates ??= new Map();
            const hidden = new Set(this._settings.get_strv('hidden-items'));
            for (const [id, actor] of items) {
                if (id === 'system-controls')
                    continue;
                const state = this._actorStates.get(actor) ?? {
                    visible: actor.visible,
                    opacity: actor.opacity,
                    reactive: actor.reactive,
                    canFocus: actor.can_focus,
                    showSignal: 0,
                    visibleSignal: 0,
                    hiddenByExtension: false,
                    parent: actor.get_parent(),
                };
                this._actorStates.set(actor, state);

                if (hidden.has(id)) {
                    state.hiddenByExtension = true;
                    actor.add_style_class_name?.('mp-hidden-control');
                    if (!state.showSignal) {
                        state.showSignal = actor.connect('show', () => {
                            if (this._settings.get_strv('hidden-items').includes(id)) {
                                actor.opacity = 0;
                                actor.hide();
                            }
                        });
                    }
                    if (!state.visibleSignal) {
                        state.visibleSignal = actor.connect('notify::visible', () => {
                            if (actor.visible && this._settings.get_strv('hidden-items').includes(id)) {
                                actor.opacity = 0;
                                actor.hide();
                            }
                        });
                    }
                    actor.opacity = 0;
                    actor.hide();
                    actor.can_focus = false;
                } else {
                    actor.remove_style_class_name?.('mp-hidden-control');
                    if (state.showSignal) {
                        actor.disconnect(state.showSignal);
                        state.showSignal = 0;
                    }
                    if (state.visibleSignal) {
                        actor.disconnect(state.visibleSignal);
                        state.visibleSignal = 0;
                    }
                    actor.opacity = state.opacity ?? 255;
                    actor.reactive = state.reactive;
                    actor.can_focus = state.canFocus;
                    if (state.hiddenByExtension) {
                        state.hiddenByExtension = false;
                        if (!actor.visible && state.visible)
                            actor.show();
                    }
                }
            }
        }

    _captureGridBaseline() {
        this._gridBaseline ??= [];
        this._gridSpans ??= new Map();
        const layout = this._grid.layout_manager;
        for (const actor of this._gridActors()) {
            if (actor.has_style_class_name?.('material-player-card'))
                continue;
            if (!this._gridBaseline.includes(actor))
                this._gridBaseline.push(actor);
            try {
                const meta = layout.get_child_meta(this._grid, actor);
                const span = meta?.column_span ?? meta?.columnSpan ??
                    (actor.has_style_class_name('quick-slider') ? 2 : 1);
                this._gridSpans.set(actor, span || (actor.has_style_class_name('quick-slider') ? 2 : 1));
            } catch (_error) {
                this._gridSpans.set(actor, actor.has_style_class_name('quick-slider') ? 2 : 1);
            }
        }
    }

        _replaceGridSequence(sequence) {
            if (!this._grid)
                return;

            const allActors = this._gridActors();
            const playerActor = this._findMaterialPlayerCard();
            const pool = playerActor && !allActors.includes(playerActor)
                ? [...allActors, playerActor]
                : allActors;
            const ordered = sequence.filter(actor => pool.includes(actor));
            for (const actor of allActors) {
                if (!ordered.includes(actor))
                    ordered.push(actor);
            }

            if (allActors.length === ordered.length &&
                allActors.every((actor, index) => actor === ordered[index]))
                return;

            const layout = this._grid.layout_manager;
            const spans = new Map(ordered.map(actor => [
                actor,
                this._gridSpans?.get(actor) ??
                (actor.has_style_class_name('quick-settings-system-item') ||
                    actor.has_style_class_name('quick-slider') ||
                    actor.has_style_class_name('material-player-card') ? 2 : 1),
            ]));
            this._reorderingGrid = true;
            try {
                for (const actor of ordered) {
                    if (actor.get_parent())
                        actor.get_parent().remove_child(actor);
                }

                const placeholder = this._grid.get_children().find(actor =>
                    !actor.get_style_class_name?.());
                let index = placeholder ? this._grid.get_children().indexOf(placeholder) :
                    this._grid.get_n_children();
                for (const actor of ordered) {
                    this._grid.insert_child_at_index(actor, index++);
                    try {
                        layout.child_set_property(this._grid, actor, 'column-span', spans.get(actor));
                    } catch (error) {
                        console.error(`Material Panel: couldn't restore tile width: ${error.message}`);
                    }
                }
            } finally {
                this._reorderingGrid = false;
            }
            this._grid.queue_relayout();
        }

        _findMaterialPlayerCard() {
            const inMenu = this._menu?.box?.get_children?.().find(actor =>
                actor.has_style_class_name?.('material-player-card'));
            if (inMenu)
                return inMenu;
            return this._grid?.get_children?.().find(actor =>
                actor.has_style_class_name?.('material-player-card')) ?? null;
        }

        _applyGridOrder(items) {
            this._captureGridBaseline();
            const sectionOrder = this._settings.get_strv('section-order');
            const sliderOrder = this._settings.get_strv('slider-order');
            const tileOrder = this._settings.get_strv('tile-order');
            const effectiveSections = sectionOrder.length
                ? sectionOrder
                : ['sliders', 'tiles', 'player', 'system'];

            const ids = new Map([...items].map(([id, actor]) => [actor, id]));
            const systemActors = this._gridBaseline.filter(actor =>
                actor.get_parent() === this._grid &&
                actor.has_style_class_name('quick-settings-system-item'));
            const movableBaseline = this._gridBaseline.filter(actor =>
                actor.get_parent() === this._grid &&
                !actor.has_style_class_name('quick-settings-system-item') &&
                !actor.has_style_class_name('material-player-card'));
            const sortCategory = (actors, order) => {
                if (!order.length)
                    return actors;
                const ranks = new Map(order.map((id, index) => [id, index]));
                return [...actors].sort((a, b) =>
                    (ranks.get(ids.get(a)) ?? Number.MAX_SAFE_INTEGER) -
                    (ranks.get(ids.get(b)) ?? Number.MAX_SAFE_INTEGER));
            };
            const sliders = sortCategory(
                movableBaseline.filter(actor => actor.has_style_class_name('quick-slider')),
                sliderOrder
            );
            const tiles = sortCategory(
                movableBaseline.filter(actor => !actor.has_style_class_name('quick-slider')),
                tileOrder
            );
            const playerActor = this._findMaterialPlayerCard();
            const playerActors = playerActor ? [playerActor] : [];

            const groups = { system: systemActors, sliders, tiles, player: playerActors };
            const sequence = [];
            for (const sec of effectiveSections) {
                if (groups[sec])
                    sequence.push(...groups[sec]);
            }
            this._replaceGridSequence(sequence);
        }

        _captureSystemBaseline(items) {
            const box = this._systemBox;
            if (!box)
                return;
            this._systemBaseline ??= [];
            for (const actor of [...box.get_children(), ...items.values()]) {
                if (!this._systemBaseline.includes(actor))
                    this._systemBaseline.push(actor);
            }
        }

        _applySystemOrder(items) {
            this._captureSystemBaseline(items);
            if (!this._systemItem || !this._systemBox)
                return;

            const powerActor = items.get('power-menu');
            for (const actor of items.values()) {
                if (actor === powerActor)
                    actor.add_style_class_name?.('material-panel-power-btn');
                else
                    actor.remove_style_class_name?.('material-panel-power-btn');
            }

            const savedOrder = this._settings.get_strv('system-order');
            const order = savedOrder.length ? savedOrder : DEFAULT_SYSTEM_ORDER;
            const ranks = new Map(order.map((id, index) => [id, index]));
            const ids = new Map([...items].map(([id, actor]) => [actor, id]));
            const originalButtons = this._systemBaseline.filter(actor => ids.has(actor));
            const sorted = [...originalButtons].sort((a, b) =>
                (ranks.get(ids.get(a)) ?? Number.MAX_SAFE_INTEGER) -
                (ranks.get(ids.get(b)) ?? Number.MAX_SAFE_INTEGER));

            const batteryActor = items.get('battery');
            const rightButtons = sorted.filter(actor => actor !== batteryActor);
            if (!this._rightPushSpacer)
                this._rightPushSpacer = new St.Widget({ x_expand: true });

            const fullOrder = [];
            if (batteryActor)
                fullOrder.push(batteryActor);
            fullOrder.push(this._rightPushSpacer);
            fullOrder.push(...rightButtons);

            const box = this._systemBox;
            const current = box.get_children();
            if (current.length === fullOrder.length &&
                current.every((actor, index) => actor === fullOrder[index]))
                return;
            for (const actor of box.get_children())
                box.remove_child(actor);
            for (const actor of fullOrder)
                if (actor.get_parent() !== box)
                    box.add_child(actor);
        }

    _restoreGridOrder() {
        try {
            const playerActor = this._findMaterialPlayerCard();
            if (playerActor && playerActor.get_parent() === this._grid && this._menu?.box) {
                this._grid.remove_child(playerActor);
                this._menu.box.add_child(playerActor);
            }
        } catch (_error) {
            // Player widget may already be destroyed during session mode change.
        }
        if (!this._grid || !this._gridBaseline)
            return;
        this._replaceGridSequence(this._gridBaseline.filter(actor => {
            try {
                return actor.get_parent() === this._grid;
            } catch (_error) {
                return false;
            }
        }));
    }

        _restoreSystemOrder() {
            if (!this._systemItem || !this._systemBaseline)
                return;
            const box = this._systemBox;
            for (const actor of box.get_children())
                box.remove_child(actor);
            for (const actor of this._systemBaseline) {
                actor.remove_style_class_name?.('material-panel-power-btn');
                if (actor.get_parent() !== box)
                    box.add_child(actor);
            }
            if (this._rightPushSpacer) {
                this._rightPushSpacer.destroy();
                this._rightPushSpacer = null;
            }
        }

        _clearActorState() {
            for (const [actor, state] of this._actorStates ?? []) {
                if (state.showSignal) {
                    try {
                        actor.disconnect(state.showSignal);
                    } catch (_error) {
                        // The actor may have been destroyed by another extension.
                    }
                }
                if (state.visibleSignal) {
                    try {
                        actor.disconnect(state.visibleSignal);
                    } catch (_error) {
                        // The actor may have been destroyed by another extension.
                    }
                }
                actor.remove_style_class_name?.('mp-hidden-control');
                actor.opacity = state.opacity ?? 255;
                if (state.parent && actor.get_parent() !== state.parent) {
                    actor.get_parent()?.remove_child(actor);
                    state.parent.add_child(actor);
                }
                actor.reactive = state.reactive;
                actor.can_focus = state.canFocus;
                if (state.hiddenByExtension && state.visible)
                    actor.show();
            }
            this._actorStates?.clear();
            this._gridBaseline = null;
            this._gridSpans = null;
            this._systemBaseline = null;
        }

        _syncFont() {
            if (!this._settings)
                return;

            const enabled = this._settings.get_boolean('use-google-sans');
            this._syncFontStyle(enabled);
            let changed = false;
            try {
                if (enabled && !this._fontFile.query_exists(null)) {
                    if (!this._fontDirectory.query_exists(null))
                        this._fontDirectory.make_directory_with_parents(null);
                    let bundledFont = this.dir.get_child('fonts')
                        .get_child('GoogleSansFlex-VF.ttf');
                    if (!bundledFont.query_exists(null))
                        bundledFont = this.dir.get_child('GoogleSansFlex-VF.ttf');
                    bundledFont.copy(this._fontFile, Gio.FileCopyFlags.NONE, null, null);
                    changed = true;
                } else if (!enabled && this._fontFile.query_exists(null)) {
                    this._fontFile.delete(null);
                    changed = true;
                }
            } catch (error) {
                logError(error, 'Material Panel: could not update Google Sans Flex');
            }

            if (changed || enabled)
                this._refreshFontMap();
        }

        _removeGoogleFont() {
            try {
                if (this._fontFile?.query_exists(null)) {
                    this._fontFile.delete(null);
                    this._refreshFontMap();
                }
            } catch (error) {
                logError(error, 'Material Panel: could not remove Google Sans Flex');
            }
        }

        _refreshFontMap() {
            const generation = ++this._fontRefreshGeneration;
            try {
                const process = Gio.Subprocess.new(
                    ['fc-cache', '-f', this._fontDirectory.get_path()],
                    Gio.SubprocessFlags.NONE
                );
                process.wait_async(null, (proc, result) => {
                    try {
                        proc.wait_finish(result);
                    } catch (error) {
                        logError(error, 'Material Panel: font cache refresh failed');
                    }
                    if (generation !== this._fontRefreshGeneration)
                        return;
                    PangoFc.FontMap.prototype.config_changed.call(
                        PangoCairo.FontMap.get_default()
                    );
                    this._syncFontStyle(this._settings?.get_boolean('use-google-sans') ?? false);
                    this._menu?.box.queue_relayout();
                });
            } catch (error) {
                logError(error, 'Material Panel: could not refresh the font map');
                PangoFc.FontMap.prototype.config_changed.call(
                    PangoCairo.FontMap.get_default()
                );
            }
        }
    }
