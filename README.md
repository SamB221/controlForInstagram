Control for Instagram

Allows you to turn off Instagram features, such as reels, the 
explore page, inboxes, and also to limit Instagram to the 
inbox itself.

## Packaging

Run `python3 build.py` to generate unsigned Firefox and Chrome ZIPs in
`web-ext-artifacts/`. The script uses only the Python standard library.
It takes the version from `manifest.json` and replaces the matching
browser ZIPs on each build. Firefox keeps the Gecko settings and Chrome
omits them. The source manifest stays unchanged during packaging.
