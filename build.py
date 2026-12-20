"""Build unsigned Firefox and Chrome releases without editing the source tree."""

import json
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parent
OUTPUT = ROOT / "web-ext-artifacts"


def main():
    manifest = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))
    version = manifest["version"]
    chrome = manifest.copy()
    del chrome["browser_specific_settings"]

    files = [ROOT / "popup.html", ROOT / "options.html"]
    for pattern in ("js/*.js", "css/*.css", "icons/*.png", "icons/*.svg"):
        files.extend(sorted(ROOT.glob(pattern)))

    OUTPUT.mkdir(exist_ok=True)
    with TemporaryDirectory(dir=OUTPUT) as staging:
        for browser, config in (("firefox", manifest), ("chrome", chrome)):
            name = f"control_for_instagram-{version}-{browser}.zip"
            archive = Path(staging) / name
            with ZipFile(archive, "w", compression=ZIP_DEFLATED) as package:
                package.writestr("manifest.json", json.dumps(config, indent=2) + "\n")
                for path in files:
                    package.write(path, path.relative_to(ROOT))
            archive.replace(OUTPUT / name)
            print(OUTPUT / name)


if __name__ == "__main__":
    main()
