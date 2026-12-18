#!/usr/bin/env bash
# Adds LiteMail to the app menu and dock (with its icon), running it straight from this folder.
#   npm run install-launcher              app menu + dock
#   npm run install-launcher -- --desktop also put a shortcut on the Desktop
#   npm run install-launcher -- --remove  undo all of it
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DATA="${XDG_DATA_HOME:-$HOME/.local/share}"
LAUNCHER="$DATA/applications/litemail.desktop"
DESKTOP_DIR="$(xdg-user-dir DESKTOP 2>/dev/null || echo "$HOME/Desktop")"
SIZES="16 24 32 48 64 128 256 512"

# The app used to be called Spark Mail: clear its old launcher and icons so there aren't two entries.
remove_old_name() {
  rm -f "$DATA/applications/spark-mail.desktop" "$DESKTOP_DIR/spark-mail.desktop"
  for s in $SIZES; do rm -f "$DATA/icons/hicolor/${s}x${s}/apps/spark-mail.png"; done
  rm -f "$DATA/icons/hicolor/scalable/apps/spark-mail.svg"
}

refresh() {
  update-desktop-database "$DATA/applications" >/dev/null 2>&1 || true
  touch "$DATA/icons/hicolor" 2>/dev/null || true
}

if [ "${1:-}" = "--remove" ]; then
  rm -f "$LAUNCHER" "$DESKTOP_DIR/litemail.desktop"
  for s in $SIZES; do rm -f "$DATA/icons/hicolor/${s}x${s}/apps/litemail.png"; done
  rm -f "$DATA/icons/hicolor/scalable/apps/litemail.svg"
  remove_old_name
  refresh
  echo "Removed the LiteMail launcher and icons."
  exit 0
fi

ELECTRON="$APP_DIR/node_modules/electron/dist/electron"
if [ ! -x "$ELECTRON" ]; then
  echo "Electron isn't installed in $APP_DIR yet. Run 'npm install' first." >&2
  exit 1
fi

remove_old_name

# Icons, in every size the desktop asks for.
for s in $SIZES; do
  install -Dm644 "$APP_DIR/build/icons/${s}x${s}.png" "$DATA/icons/hicolor/${s}x${s}/apps/litemail.png"
done
install -Dm644 "$APP_DIR/build/icon.svg" "$DATA/icons/hicolor/scalable/apps/litemail.svg"

# Quote a path for the Exec= line (desktop entry spec: escape " ` $ and \ inside quotes).
q() { printf '"%s"' "$(printf '%s' "$1" | sed -e 's/\\/\\\\\\\\/g' -e 's/["`$]/\\\\&/g')"; }

mkdir -p "$(dirname "$LAUNCHER")"
cat > "$LAUNCHER" <<DESKTOP
[Desktop Entry]
Type=Application
Version=1.0
Name=LiteMail
GenericName=Email Client
Comment=Smart email client with Claude built in
Exec=$(q "$ELECTRON") $(q "$APP_DIR")
Icon=litemail
Terminal=false
Categories=Network;Email;
Keywords=mail;email;inbox;gmail;
StartupNotify=true
StartupWMClass=litemail
DESKTOP
chmod 644 "$LAUNCHER"

if [ "${1:-}" = "--desktop" ]; then
  mkdir -p "$DESKTOP_DIR"
  install -m755 "$LAUNCHER" "$DESKTOP_DIR/litemail.desktop"
  # GNOME only runs desktop shortcuts that are marked as trusted.
  gio set "$DESKTOP_DIR/litemail.desktop" metadata::trusted true 2>/dev/null || true
  echo "Added a shortcut to $DESKTOP_DIR."
fi

refresh
echo "LiteMail is now in your app menu. Open it from there, then right-click its dock icon and choose 'Pin to Dash' to keep it."
