"""Convert the 2006–2026 Henan question booklet. Python 3 standard library only.

Run with the original .docx path. Without --write this compares the conversion
to the shipped data and does not write anything. No document code is executed.
"""
from argparse import ArgumentParser
from collections import defaultdict
import json
from pathlib import Path
import re
from xml.etree import ElementTree
from zipfile import ZipFile

OUT = Path(__file__).resolve().parents[1] / 'henan'
W = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'
NAMES = {
    'Word Formation': 'form', 'Vocabulary and Structure': 'vocab',
    'Reading Comprehension': 'read', 'Cloze': 'cloze', 'Translation': 'trans',
    'True or False': 'judge', 'Writing': 'writing', 'Error Correction': 'error'
}
TITLES = {
    'form': '词形转换', 'vocab': '词汇与结构', 'read': '阅读理解', 'cloze': '完形填空',
    'judge': '判断正误', 'error': '改错', 'writing': '写作', 'e2c': '英译汉',
    'c2e': '汉译英', 'bank': '选词填空', 'talk': '对话翻译'
}
# Short labels for navigating the four passages. These are not part of the exam text.
TOPICS = {
    2006: '美国的养老照护|不识字的年轻人|外科医生的入会申请|智力与成长环境',
    2007: '无处不在的广告|给予和获得|早餐与健康|电脑与工作效率',
    2008: '拖延的心理|宠物鹦鹉|生活习惯的变迁|成长与年龄',
    2009: '波斯王子与故事|包装与广告|英国人与莎士比亚|美国的销售税',
    2010: '海底火山与岛屿|海明威的生平|未来的人类|拍卖与竞价',
    2011: '快速眼动睡眠|狐狸和农场主|美国文化中的爱情|麦当劳的起源',
    2012: '加拿大的寄宿生活|北京的人行天桥|公共交通上的礼让|英国人的家庭观念',
    2013: '触觉和认知|甲壳虫汽车的回归|服饰与地域文化|高压锅使用安全',
    2014: '理解与亲密关系|圣诞节的礼物|帮助认知障碍患者的犬只|免费发行音乐',
    2015: '学外语的室友|不同年龄的愿望|富裕家庭的孩子|一次数学考试',
    2016: '有了孩子后的生活|海啸与自然灾害|全球变暖的代价|北美的冰山水',
    2017: '白宫参观指南|雇用条款|犯罪与安全防范|我的大学生活',
    2018: '度假营地|鸡肉面条沙拉食谱|安全警示与须知|大脑与糖的摄入',
    2019: '高风险运动|独自飞越大西洋|冬奥会与邮票|用真话误导他人',
    2020: '旅行与看世界|输血与血型|阅读习惯研究|好莱坞电影中的原住民',
    2021: '我为什么踢足球|早餐时听到的面试|快乐与幸福|炫耀性消费',
    2022: '玛丽的圣诞节|情感与理性|中国的出生率|互联网社区',
    2023: '肥皂的历史|妈妈的朋友圈|残障人士的活动|中国科幻的发展',
    2024: '年轻人的节俭生活|埃塞俄比亚的鲁班工坊|深圳与全球品牌|新疆水库与水资源',
    2025: '人工智能技术的发展|国潮与现代产品|免签政策与旅行|气候变化与“一带一路”',
    2026: '拥抱树木与身心健康|玻利维亚的志愿服务|校园里的卡片手机|上海的国际美食'
}
QUESTION = re.compile(r'^(\d{1,3})\.\s*')
BLANK = re.compile(r'_+(\d+)_+|\((\d{2})\)')


def verify(ok, detail):
    if not ok:
        raise ValueError(detail)


def rows_from(path):
    with ZipFile(path) as doc:
        body = ElementTree.fromstring(doc.read('word/document.xml')).find(W + 'body')
    verify(body.find('.//' + W + 'tbl') is None and body.find('.//' + W + 'drawing') is None,
           'This edition contains graphics or tables. Review manually.')
    years = defaultdict(list)
    for p in body.findall(W + 'p'):
        style = p.find('./' + W + 'pPr/' + W + 'pStyle')
        kind = style.get(W + 'val') if style is not None else ''
        raw = ''.join(node.text or '' if node.tag == W + 't' else ' '
                      if node.tag in (W + 'br', W + 'tab') else '' for node in p.iter())
        line = re.sub(r'\s+', ' ', raw).strip()
        if kind == '1':
            year = int(line[:4])
            years[year].append(('title', line))
        elif years and line:
            verify(kind in ('2', '3', 'aa', 'ab', 'ac', 'af'), line)
            years[year].append((kind, line))
    verify(list(years) == list(TOPICS), 'Unexpected years')
    return years


def sections(rows, style):
    groups = []
    for kind, line in rows:
        if kind == style:
            groups.append((line, []))
        else:
            verify(bool(groups), line)
            groups[-1][1].append((kind, line))
    return groups


def options(line, letters='ABCD'):
    # D may itself mention the letters A, B and C. Retain all of that text.
    found = list(re.finditer(r'(?<!\S)([' + letters + r'])\.\s*', line))[:len(letters)]
    verify(''.join(m[1] for m in found) == letters and found[0].start() == 0, line)
    ends = [m.start() for m in found[1:]] + [len(line)]
    result = {m[1]: line[m.end():end].strip() for m, end in zip(found, ends)}
    verify(all(result.values()) and ''.join(k + '.' + v.replace(' ', '') for k, v in result.items()) == line.replace(' ', ''), line)
    return result


def passage(text, blanks):
    spans = [[m.start(), m.end(), int(m[1] or m[2])] for m in BLANK.finditer(text)] if blanks else []
    return {'en': text, 'spans': spans}


def check_text(year, rows, units):
    """Round-trip the complete booklet, excluding layout whitespace and synthetic True/False buttons."""
    original = ''.join(t for _, t in rows)
    rebuilt = [rows[0][1]]
    last_heading = last_section = last_directions = None
    for unit in units:
        heading, section, directions = unit['heading'], unit.get('subheading'), unit['directions']
        if heading != last_heading:
            rebuilt.append(heading)
            last_section = last_directions = None
        reading = unit['id'].startswith('r')
        if section and not reading and section != last_section:
            rebuilt.append(section)
        if directions and directions != last_directions:
            rebuilt.append(directions)
        if reading:
            rebuilt.append(section)
        last_heading, last_section, last_directions = heading, section, directions
        rebuilt.extend(unit.get('prompt', []))
        rebuilt.extend(p['en'] for p in unit['passages'])
        if unit['id'] == 'bank':
            rebuilt.append('选项：')
            rebuilt.extend(k + '.' + t for k, t in unit['options'].items())
            continue
        for q in unit['questions']:
            rebuilt.append(str(q['n']) + '.' + q['stem'])
            if unit['id'] != 'judge':
                rebuilt.extend(k + '.' + t for k, t in q.get('options', {}).items())
    verify(''.join(original.split()) == ''.join(''.join(rebuilt).split()), f'Text mismatch in {year}')


def questions(lines, name, first):
    questions = []
    for _, line in lines:
        marker = QUESTION.match(line)
        if marker:
            n = int(marker[1])
            verify(n == first + len(questions), line)
            questions.append([n, line[marker.end():]])
        else:
            verify(questions, line)
            # A wrapped option, question stem or second line of dialogue.
            questions[-1][1] += ' ' + line
    result = []
    for n, line in questions:
        match = re.search(r'(?<!\S)A\.\s*', line)
        q = {'n': n, 'stem': line[:match.start()].strip() if match else line}
        if match:
            q['options'] = options(line[match.start():])
        elif name == 'judge':
            q['options'] = {'A': 'True', 'B': 'False'}
        if name in ('read', 'vocab', 'cloze'):
            verify('options' in q, line)
        if name == 'error' and match:
            q['correction'] = True
        result.append(q)
    return result


def convert(year, rows):
    units = []
    first = 1

    def add(name, lines, heading, directions='', subheading='', topic=''):
        nonlocal first
        kind = 'read' if name in ('r1', 'r2', 'r3', 'r4') else name
        sheet_id = 'hn-' + ('write' if name == 'writing' else name)
        verify(len(sheet_id) <= 8, sheet_id)
        unit = {'id': name, 'sheetId': sheet_id, 'title': TITLES[kind], 'heading': heading,
                'directions': directions, 'passages': [], 'questions': []}
        if topic:
            unit['topic'] = topic
        if subheading:
            unit['subheading'] = subheading
        if name == 'writing':
            unit['prompt'] = [line for _, line in lines]
            verify(unit['prompt'], year)
        elif name == 'bank':
            # A wrapped last option in 2022 has body style instead of option style.
            split = next(i for i, (_, t) in enumerate(lines) if t.startswith('选项：'))
            pool = ' '.join(t for _, t in lines[split:])
            unit['options'] = options(pool[3:].strip(), 'ABCDEFGHIJ')
            unit['passages'] = [passage(t, True) for _, t in lines[:split]]
            unit['questions'] = [{'n': n} for n in range(first, first + 5)]
        else:
            # 2013 and 2018 contain numbered lists inside the reading passages.
            cut = next(i for i, (_, line) in enumerate(lines)
                       if QUESTION.match(line) and int(QUESTION.match(line)[1]) == first)
            unit['passages'] = [passage(t, name == 'cloze') for k, t in lines[:cut]]
            unit['questions'] = questions(lines[cut:], kind, first)
            if kind in ('judge', 'read'):
                verify(len(unit['questions']) == 5 and unit['passages'], (year, name))
        if name in ('bank', 'cloze'):
            blanks = [n for p in unit['passages'] for _, _, n in p['spans']]
            verify(blanks == [q['n'] for q in unit['questions']], (year, name, blanks))
        first += len(unit['questions'])
        units.append(unit)

    def separate_directions(lines):
        boundary = next(i for i, (k, _) in enumerate(lines) if k != 'aa')
        return lines[boundary:], ' '.join(t for k, t in lines[:boundary])

    for heading, lines in sections(rows[1:], '2'):
        kind = next(v for k, v in NAMES.items() if k in heading)
        if kind == 'writing':
            add(kind, lines, heading)
        elif kind == 'trans':
            groups = sections(lines, '3') if lines[0][0] == '3' else [('', lines)]
            for index, (subtitle, group) in enumerate(groups):
                rest, directions = separate_directions(group)
                if 2010 <= year <= 2020 and index == 0:
                    split = next(i for i, (_, t) in enumerate(rest) if t.startswith('86.'))
                    add('c2e', rest[:split], heading, directions, subtitle)
                    add('e2c', rest[split:], heading, directions, subtitle)
                else:
                    name = (['e2c', 'bank', 'c2e'] if year >= 2021 else
                            ['c2e', 'talk' if year == 2010 else 'e2c'])[index]
                    add(name, rest, heading, directions, subtitle)
        else:
            rest, directions = separate_directions(lines)
            if kind == 'read':
                readings = sections(rest, 'af')
                verify(len(readings) == 4, year)
                for i, (label, group) in enumerate(readings):
                    add('r' + str(i + 1), group, heading, directions, label, TOPICS[year].split('|')[i])
            else:
                add(kind, rest, heading, directions)
    verify(first == (101 if year < 2021 else 71), year)
    verify(len(set(u['id'] for u in units)) == len(units), year)
    check_text(year, rows, units)
    return {'year': year, 'title': rows[0][1], 'units': units}


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('docx', type=Path)
    parser.add_argument('--write', action='store_true')
    args = parser.parse_args()
    papers = {year: convert(year, rows) for year, rows in rows_from(args.docx).items()}
    catalog = {year: [{k: u[k] for k in ('id', 'sheetId', 'title', 'topic') if k in u}
                      for u in p['units']] for year, p in papers.items()}
    if args.write:
        OUT.mkdir(exist_ok=True)
    for name, data in {**papers, 'catalog': catalog}.items():
        path = OUT / (str(name) + '.json')
        encoded = json.dumps(data, ensure_ascii=False, indent=2) + '\n'
        if args.write:
            path.write_text(encoded, encoding='utf-8')
        else:
            verify(path.read_text(encoding='utf-8') == encoded, path)
    total = sum(len(units) for units in catalog.values())
    print(f'Validated {len(papers)} papers, {total} sections, 1,920 numbered questions and 21 writing prompts.')


if __name__ == '__main__':
    main()
