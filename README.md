<div align="center">

# **Material Panel**
Google's Material You-style quick panel settings theme extension for GNOME
</div>

## Features
- 🖌️ Material-style buttons, sliders, power menu, and color scheme.
- ↕️ Hide and move the buttons and sliders' position (almost) wherever you want!
- 🗛 Google Sans Flex font support.
- 🤝 Support integration with [Material Player](https://github.com/fayyeon/material-player) and [ChromaLeon](https://github.com/Fabito02/ChromaLeon).

Note: Turning off this extension would broke the appearance of GNOME's native quick panel settings temporarily. To restore how it looks by default, reload the shell by signing out and login back.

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

Reload the shell by signing out and login back to load the extension. Open GNOME Extensions and select **Material Panel** to configure it. Support GNOME Shell 45–51.

## Files

- `extension.js` themes Quick Settings, draws pill sliders with progressive icons, manages the customized power menu, and applies section/control ordering.
- `prefs.js` provides the extension settings page.
- `schemas/org.gnome.shell.extensions.material-panel.gschema.xml` defines the saved settings.
- `stylesheet.css` styles the Quick Settings panel, tiles, sliders, header controls, and power menu.
- `metadata.json` contains the extension ID and GNOME Shell compatibility list.
- `fonts/GoogleSansFlex-VF.ttf` and `fonts/OFL.txt` provide the optional Google Sans Flex typeface and its license.

## License
Licensed under the [GNU General Public License v3.0](LICENSE).
