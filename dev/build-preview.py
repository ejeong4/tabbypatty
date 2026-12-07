# Regenerates preview.html from the extension's app.html, with the mocks injected.
from pathlib import Path

here = Path(__file__).parent
html = (here.parent / "extension" / "app.html").read_text()
html = html.replace('href="app.css"', 'href="../extension/app.css"').replace('href="icons/', 'href="../extension/icons/')
html = html.replace('<script type="module" src="app.js">', '<script src="mock-chrome.js"></script>\n  <script type="module" src="../extension/app.js">')
(here / "preview.html").write_text(html)
print("wrote preview.html")
