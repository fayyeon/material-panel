<div align="center">

# **Material Panel**
Theme GNOME Quick Settings with an AOSP Material You style, customizable section and control order, AOSP pill sliders, circular power menu, and optional Google Sans Flex typography.
</div>

## Install

Clone the repository into your GNOME Shell extensions directory, compile the settings schema, then enable the extension:

```sh
mkdir -p "$HOME/.local/share/gnome-shell/extensions"
git clone https://github.com/fayyeon/material-panel.git \
  "$HOME/.local/share/gnome-shell/extensions/material-panel@fayyeon.github.io"
glib-compile-schemas \
  "$HOME/.local/share/gnome-shell/extensions/material-panel@fayyeon.github.io/schemas"
gnome-extensions enable material-panel@fayyeon.github.io
```

Sign out and back in to load the extension. Open GNOME Extensions and select **Material Panel** to configure its power menu position, font, animations, section order, and Quick Settings controls. The extension declares support for GNOME Shell 45–51.

## Files

- `extension.js` themes Quick Settings, draws AOSP pill sliders with progressive icons, manages the circular power menu, and applies section/control ordering.
- `prefs.js` provides the extension settings page.
- `schemas/org.gnome.shell.extensions.material-panel.gschema.xml` defines the saved settings.
- `stylesheet.css` styles the Quick Settings panel, tiles, sliders, header controls, and power menu.
- `metadata.json` contains the extension ID and GNOME Shell compatibility list.
- `fonts/GoogleSansFlex-VF.ttf` and `fonts/OFL.txt` provide the optional Google Sans Flex typeface and its license.

## License
Licensed under the [GNU General Public License v3.0](LICENSE).
