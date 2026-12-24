"""Optional build step for the tiny chooser face using the existing OFL UI font."""
from pathlib import Path
from fontTools import subset
from fontTools.ttLib import TTFont

root = Path(__file__).resolve().parents[1] / 'fonts'
font = TTFont(next(root.glob('han-00-*.woff2')), recalcTimestamp=False)
chars = '浙江山东河南江苏四川辽宁省专升本英语历年真题我的单词选择份正在载入'
assert set(map(ord, chars)) <= set(font.getBestCmap())
options = subset.Options()
options.name_IDs = [0, 1, 2, 3, 4, 5, 6, 13, 14]
sub = subset.Subsetter(options)
sub.populate(text=chars)
sub.subset(font)
font.save(root / 'entrance.woff2')
