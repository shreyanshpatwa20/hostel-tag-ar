"""Print the centre "x y" of the first on-screen element whose text or
accessibility label contains the given words (from a uiautomator dump)."""
import re, sys
xml = open(sys.argv[1], encoding='utf-8').read()
want = sys.argv[2].lower()
for m in re.finditer(r'<node [^>]*>', xml):
    node = m.group(0)
    text = (re.search(r' text="([^"]*)"', node) or [None, ''])[1]
    desc = (re.search(r' content-desc="([^"]*)"', node) or [None, ''])[1]
    if want in text.lower() or want in desc.lower():
        x1, y1, x2, y2 = map(int, re.search(r'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', node).groups())
        print((x1 + x2) // 2, (y1 + y2) // 2)
        sys.exit(0)
sys.exit(1)
