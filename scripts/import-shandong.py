"""Convert the supplied Shandong DOCX, or verify a conversion without writing files."""
import argparse
import json
import re
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import ZipFile

OUT = Path(__file__).resolve().parents[1] / "shandong"
W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
TITLES = dict(form="词形转换", vocab="词汇与结构", usage="词语用法", gram="语法结构",
              bank="选词填空", short="简答题", terms="术语匹配", match="英汉匹配",
              gap="七选五", e2c="英译汉", c2e="汉译英", writing="写作")
# Navigation labels only. No solutions or translations are inferred.
TOPICS = """家庭节能计划|年轮与天气
抑郁症研究|律师与法律服务
对权威的思考|公共产品|环境保护
通信与信息传播|价格与供求|货币的用途
高等教育的变化|智力与成长环境|机动车与交通安全
唱片店的故事|体育活动与学生|维生素与健康
跨文化沟通|汽车与出行|硅谷与成功
学习的责任|中国的白领群体|航空安全
旅行与时差|狗与人类|美国大学入学
俄罗斯芭蕾训练|现代生活的便利|马克·吐温
居住空间|世界通用语|洛杉矶地震
写作与职业理想|在美国旅行|诗人狄金森
幸福生活的要素|阅读与对话|贫困线
儿童上网|大学学位|我与妮娜
两性平等|早起的习惯|说话的语调
如何安慰朋友|生物学的商业应用|星期的由来
求职与招聘|社交媒体的影响力|儿童理财应用
石头剪刀布|极简生活|祖辈与社交网络
收藏心理|视障人士的生活|外卖与塑料垃圾
园艺与季节|移动电话的诞生|座头鲸的歌声
大学课堂的注意力|学校周边的限速|睡眠时长与焦虑
办公室里的猫|步行锻炼|蚂蚁与交通拥堵
如何取消约定|要给孩子装座机吗|海边为何有沙漠""".splitlines()


def text(node):
    return "".join((e.text or "") if e.tag == W+"t" else "\t" if e.tag == W+"tab"
                   else "\n" if e.tag == W+"br" else "" for e in node.iter())


def length(s):
    # JS indexes strings by UTF-16 code units.
    return len(s.encode("utf-16-le")) // 2


def read_docx(path):
    with ZipFile(path) as z:
        body = ET.fromstring(z.read("word/document.xml")).find(W+"body")
    assert body.find(".//"+W+"drawing") is None
    for p in body:
        if p.tag == W+"tbl":
            cells = [[[text(v).strip() for v in c.findall(W+"p")] for c in r.findall(W+"tc")]
                     for r in p.findall(W+"tr")]
            yield "Table", cells, []
        elif p.tag == W+"p" and text(p).strip():
            raw = text(p)
            start = -length(raw[:len(raw) - len(raw.lstrip())])
            marks = []
            for run in p.iter(W+"r"):
                end = start + length(text(run))
                line = run.find(W+"rPr/"+W+"u")
                if line is not None and line.get(W+"val") != "none":
                    marks.append([start, end, None])
                start = end
            yield p.find(W+"pPr/"+W+"pStyle").get(W+"val"), raw.strip(), marks


def split(rows, predicate):
    indices = [i for i, row in enumerate(rows) if predicate(*row[:2])] + [len(rows)]
    return rows[:indices[0]], [rows[i:j] for i, j in zip(indices, indices[1:])]


def join(rows):
    return "\n".join(v for _, v, _ in rows)


def flat(v):
    return "".join(map(flat, v)) if isinstance(v, list) else v


def same(a, b):
    a, b = (re.sub(r"\s+", "", s) for s in (a, b))
    if a != b:
        n = next((i for i, (x, y) in enumerate(zip(a, b)) if x != y), min(len(a), len(b)))
        raise ValueError(f"Source mismatch at {n}: {a[n:n+50]!r} / {b[n:n+50]!r}")


def letters(options):
    return "".join(k + ". " + v for k, v in options.items())


def choices(s, sizes):
    last = "ABCDEFGHIJKLMNOPQRS"[max(sizes)-1]
    indexes = list(re.finditer(r"(?<!\S)([A-" + last + r"])\.\s*", s))
    result = {m[1]: s[m.end():indexes[i+1].start() if i+1 < len(indexes) else None].strip()
              for i, m in enumerate(indexes)}
    assert len(result) in sizes and "".join(result) == "ABCDEFGHIJKLMNOPQRS"[:len(result)], s
    assert all(result.values()), s
    same(s, letters(result))
    return result


def stem(s):
    m = re.fullmatch(r"(\d+)\.\s*(.+)", s, re.S)
    assert m, s
    return dict(n=int(m[1]), stem=m[2])


def passage(row, blanks=False):
    style, s, marks = row
    assert style in ("Paper", "Smallhead"), row
    spans = [[length(s[:m.start()]), length(s[:m.end()]), int(m[1])]
             for m in re.finditer(r"_+(\d+)_+", s)] if blanks else []
    value = dict(en=s, spans=spans)
    if marks:
        value["targets"] = marks
    return value


def read_matching(u, rows):
    groups = u["groups"] = []
    if u["id"] == "terms":
        pool, rest = split(rows, lambda _, s: s.startswith("Example"))
        example, *items = rest[0]
        u["example"] = example[1]
        groups.append(dict(label="", options=choices(join(pool), (18, 19))))
        for row in items:
            q = stem(row[1])
            assert q["stem"].count("（　　）") == 2 and "\t" in q["stem"]
            u["questions"].append(dict(**q, pair=True, group=0))
        return
    assert len(rows) == 4
    for i in range(2):
        label, table = rows[2*i:2*i+2]
        assert label[0] == "Smallhead" and table[0] == "Table"
        [left, right] = table[1][0]
        assert len(left) == len(right) == 4
        groups.append(dict(label=label[1], options=choices("\n".join(right), (4,))))
        u["questions"].extend(dict(**stem(s), group=i) for s in left)


def content(u, rows):
    key = u["id"]
    if key == "writing":
        u["prompt"] = [v for style, v, _ in rows if style != "Table"]
        for i, (style, table, _) in enumerate(rows):
            if style == "Table":
                assert i == 1
                headers, *body = [["\n".join(c) for c in row] for row in table]
                u["table"] = dict(headers=headers, rows=body)
        return
    directions = []
    while rows and rows[0][0] == "Guide":
        directions.append(rows.pop(0))
    u["directions"] = join(directions)
    if key in ("match", "terms"):
        read_matching(u, rows)
    elif key in ("bank", "gap"):
        if key == "bank":
            style, table, _ = rows.pop(0)
            assert style == "Table"
            u["options"] = choices("\n".join(flat(c) for r in table for c in r), (10, 12, 15))
        else:
            rows, opts = split(rows, lambda style, _: style == "Choices")
            u["options"] = choices(join(sum(opts, [])), (7,))
        u["passages"] = [passage(r, True) for r in rows]
        u["questions"] = [dict(n=n) for p in u["passages"] for _, _, n in p["spans"]]
        assert [q["n"] for q in u["questions"]] == list(range(1, 11) if key == "bank" else range(26, 31))
    elif key in ("e2c", "c2e") and re.match(r"3[12]\.", u["directions"]):
        u["questions"] = [dict(n=int(u["directions"][:2]), stem=join(rows))]
    else:
        paragraphs, questions = split(rows, lambda style, _: style == "Stem")
        u["passages"] = [passage(r) for r in paragraphs]
        for item, *rest in questions:
            q = stem(item[1])
            if rest and rest[0][0] == "Choices":
                q["options"] = choices(join(rest), (4,))
            elif rest:
                assert key == "short" and all(x[0] == "Paper" for x in rest)
                q["stem"] += "\n" + join(rest)
            u["questions"].append(q)
    assert u["questions"], key


def reconstruct(u):
    """Recover the original reading order, including each cell of all 16 tables."""
    key = u["id"]
    s = u.get("directions", "")
    if key == "writing":
        prompt = u["prompt"]
        table = u.get("table", {})
        return prompt[0] + flat(table.get("headers", [])) + flat(table.get("rows", [])) + flat(prompt[1:])
    if key == "bank":
        s += letters(u["options"])
    s += "".join(p["en"] for p in u["passages"])
    if key in ("gap", "bank"):
        return s + (letters(u["options"]) if key == "gap" else "")
    if re.match(r"3[12]\.", u["directions"]):
        return s + u["questions"][0]["stem"]
    if key == "terms":
        s += letters(u["groups"][0]["options"]) + u["example"]
    for i, q in enumerate(u["questions"]):
        if key == "match" and i % 4 == 0:
            group = u["groups"][q["group"]]
            s += group["label"]
        s += str(q["n"]) + ". " + q["stem"] + letters(q.get("options", {}))
        if key == "match" and i % 4 == 3:
            s += letters(group["options"])
    return s


def partition(rows, year, part):
    if part == 0:
        if year <= 2005:
            ids = ["form", "vocab"]
        elif year == 2009:
            ids = ["usage", "gram"]
        else:
            return [], [("bank" if year >= 2020 else "vocab", "", rows)]
    elif part == 1:
        if year <= 2008:
            ids = ["r1", "r2", "terms" if year <= 2005 else "r3", "short"]
        elif year == 2009:
            ids = ["r1", "r2", "match", "r3"]
        else:
            ids = ["r1", "r2", "r3"]
            if year < 2013:
                ids.append("match")
            elif year >= 2020:
                ids.append("gap")
    elif part == 2:
        ids = ["e2c", "c2e"]
    else:
        return [], [("writing", "", rows)]

    def section(style, s):
        if part != 1:
            return style == "Smallhead"
        if year == 2009:
            return style == "Smallhead" and s.startswith("第")
        return style == "Heading3" or (style == "Smallhead" and s.startswith("Section B"))

    preface, blocks = split(rows, section)
    assert len(blocks) == len(ids), (year, part, len(blocks))
    if year in (2007, 2008) and part == 1:
        blocks[-1].insert(0, blocks[-2].pop())
    result = []
    for key, block in zip(ids, blocks):
        n = 2 if block[0][1].startswith("Reading Comprehension (2)") else 1
        result.append((key, join(block[:n]), block[n:]))
    return preface, result


def convert(rows):
    year = int(rows[0][1][:4])
    notices, parts = split(rows[1:], lambda style, _: style == "Heading2")
    assert len(parts) == 4
    paper = dict(year=year, title=rows[0][1], notice=join(notices), units=[])
    if year < 2020:
        assert "略" in paper["notice"]
        paper["omission"] = "原卷中" + ("听力和阅读理解 B 节" if year >= 2013 else "听力") + "标为「略」。"
    for i, part in enumerate(parts):
        heading, *body = part
        tail = ""
        if i == 1 and 2013 <= year <= 2019:
            tail = body.pop()[1]
            assert "略" in tail
            paper["notice"] += "\n" + tail
        common, sections = partition(body, year, i)
        rebuilt = heading[1] + join(common)
        for key, subheading, items in sections:
            reading = key.startswith("r")
            u = dict(id=key, sheetId="sd-" + ("write" if key == "writing" else key),
                     title="阅读理解" if reading else TITLES[key])
            if reading:
                u["topic"] = TOPICS[year - 2004].split("|")[int(key[1]) - 1]
            u.update(heading=join([heading] + common), subheading=subheading, passages=[], questions=[])
            content(u, items)
            rebuilt += subheading + reconstruct(u)
            paper["units"].append(u)
        same("".join(flat(r[1]) for r in part), rebuilt + tail)
    nums = [q["n"] for u in paper["units"] for q in u["questions"]]
    first, last = {2004: (11, 70), 2005: (21, 80)}.get(
        year, (16, 65) if year < 2009 else (21, 80) if year < 2020 else (1, 32))
    assert nums == [n for n in range(first, last+1) if not (2013 <= year <= 2019 and 63 <= n <= 70)], (year, nums)
    return paper


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("docx", type=Path)
    parser.add_argument("--write", action="store_true", help="save verified papers to shandong/")
    args = parser.parse_args()
    _, papers = split(list(read_docx(args.docx)), lambda style, _: style == "Heading1")
    assert sum(row[0] == "Table" for paper in papers for row in paper) == 16
    result = {}
    for rows in papers:
        try:
            paper = convert(rows)
        except Exception:
            print(rows[0][1])
            raise
        result[paper["year"]] = paper
    assert list(result) == list(range(2004, 2027))
    units = [u for paper in result.values() for u in paper["units"]]
    assert sum(len(p.get("targets", [])) for u in units for p in u["passages"]) == 27
    count = sum(len(u["questions"]) for u in units)
    result["catalog"] = {str(y): [{k: u[k] for k in ("id", "sheetId", "title", "topic") if k in u}
                                  for u in paper["units"]] for y, paper in result.items()}
    if args.write:
        OUT.mkdir(exist_ok=True)
    for key, obj in result.items():
        target = OUT / f"{key}.json"
        if args.write:
            target.write_text(json.dumps(obj, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        elif json.loads(target.read_text(encoding="utf-8")) != obj:
            raise ValueError(f"Different content in {target}")
    print(f"Verified 23 papers, {len(units)} sections, {count} numbered questions and 23 writing tasks.")


if __name__ == "__main__":
    main()
