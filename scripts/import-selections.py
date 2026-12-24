"""Import or check the three DOCX selections. Never follow links or execute document code."""
import argparse
import json
import re
from collections import Counter
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
SOURCES = {
    "sichuan": ("sc", "四川省普通专升本大学英语"),
    "liaoning": ("ln", "辽宁省普通专升本英语"),
    "jiangsu": ("js", "江苏省普通高校专转本英语"),
}
KINDS = {"词汇与语法": "vocab", "词形转换": "form", "英译汉": "e2c", "汉译英": "c2e", "写作": "writing"}


def text(p):
    return "".join((e.text or "") if e.tag == W+"t" else "\t" if e.tag == W+"tab"
                   else "\n" if e.tag == W+"br" else "" for e in p.iter()).strip()


def pages(body):
    """Each selected paper starts with a table containing a title and a QR code."""
    groups = []
    section = None
    for node in body:
        if node.tag == W+"tbl":
            groups.append((text(node.find(".//"+W+"p")), []))
            section = None
        elif groups and node.tag == W+"p" and (line := text(node)):
            style = node.find(W+"pPr/"+W+"pStyle")
            if style is not None and style.get(W+"val") == "Smallhead":
                section = None
                # Only a real exercise heading opens a section. A PDF index and
                # the blank '题目记录' pages contain no stems or choices.
                label, _, directions = line.partition("\t")
                title = re.sub(r"^\d+\.\s*", "", label)
                if title in KINDS:
                    section = []
                    groups[-1][1].append((label, title, directions, section))
                elif line != "题目记录" and "点击页码打开对应的 PDF 题页" not in line:
                    raise ValueError(f"Unknown heading: {line}")
            elif section is not None:
                section.append(line)
    return groups


def parse_questions(lines, kind):
    questions = []
    src = iter(lines)
    restored = []
    for line in src:
        match = re.fullmatch(r"(\d+)\.\s+(.+)", line, re.S)
        if match:
            q = {"n": int(match[1]), "stem": match[2]}
            restored.append(f"{q['n']}.  {q['stem']}")
        else:
            # These are local positions within an excerpt, not original numbers.
            q = {"n": len(questions)+1, "local": True, "stem": line}
            restored.append(q["stem"])
        if kind == "vocab":
            opts = {}
            cells = next(src, "").split("\t")
            for cell in cells:
                m = re.fullmatch(r"([A-D])\.\s+(.+)", cell)
                if not m or m[1] in opts:
                    raise ValueError(f"Incomplete choices for {line}")
                opts[m[1]] = m[2]
            if list(opts) != list("ABCD"):
                raise ValueError(f"Missing options for {line}")
            q["options"] = opts
            restored.append("\t".join(f"{k}.  {v}" for k,v in opts.items()))
        if kind in ("vocab", "form") and "___" not in q["stem"]:
            raise ValueError(f"Missing blank in {line}")
        questions.append(q)
    if not questions or len({q["n"] for q in questions}) != len(questions) or restored != lines:
        raise ValueError(f"Check the source for {kind}: {lines}")
    return questions


def convert(docx):
    with ZipFile(docx) as z:
        body = ET.fromstring(z.read("word/document.xml")).find(W+"body")
    subject = text(body.find(W+"p"))
    region, prefix = next((r, p) for r, (p, name) in SOURCES.items() if name == subject)
    papers = {}
    for heading, sections in pages(body):
        if not sections:
            if region == "jiangsu" and heading.startswith("2018、2019 年"):
                continue
            raise ValueError(f"Unexpected empty page: {heading}")
        year = int(heading[:4])
        edition = re.search(r"选题（([一二])）\s+(.+)", heading)
        second = bool(edition and edition[1] == "二")
        selection = "真题选编"
        if "考后回忆版" in heading:
            selection = "考后回忆版"
        elif region == "jiangsu" and year == 2021:
            selection = "教材选题"
        paper = papers.setdefault(year, dict(year=year, title=f"{year} 年{subject}",
                                             selection=selection, units=[]))
        for label, title, directions, lines in sections:
            if not lines or not directions:
                raise ValueError(f"Incomplete section: {year} {title}")
            kind = KINDS[title]
            key = kind + ("-b" if second else "")
            sheet = ("writb" if second else "write") if kind == "writing" else kind+("b" if second else "")
            unit = dict(id=key, sheetId=prefix+"-"+sheet, title=title)
            if edition:
                unit["edition"] = edition[2]
            if second:
                unit["kind"] = kind
            unit["heading"] = paper["title"] + (" · "+edition[2] if edition else "") + " · " + label
            unit.update(directions=directions, passages=[], questions=[])
            if kind == "writing":
                if len(lines) < 2:
                    raise ValueError(f"Missing writing requirements: {year}")
                if label[0].isdigit():
                    unit["writingNumber"] = int(label.split(".")[0])
                unit["prompt"] = lines
            else:
                unit["questions"] = parse_questions(lines, kind)
            if any(u["id"] == key or u["sheetId"] == unit["sheetId"] for u in paper["units"]):
                raise ValueError(f"Duplicate section: {year} {key}")
            paper["units"].append(unit)
    return region, papers


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("docx", nargs="+", type=Path)
    parser.add_argument("--write", action="store_true", help="write verified selections to their province directories")
    args = parser.parse_args()
    for path in args.docx:
        region, papers = convert(path)
        dest = ROOT / region
        if args.write:
            dest.mkdir(exist_ok=True)
        catalog = {str(year): [{k:u[k] for k in ("id","sheetId","title","kind","edition") if k in u}
                              for u in paper["units"]] for year, paper in papers.items()}
        for name, obj in {**papers, "catalog": catalog}.items():
            target = dest / f"{name}.json"
            if args.write:
                target.write_text(json.dumps(obj, ensure_ascii=False, indent=2)+"\n", encoding="utf-8")
            elif json.loads(target.read_text(encoding="utf-8")) != obj:
                raise ValueError(f"Source mismatch: {target}")
        stats = Counter()
        for units in papers.values():
            for unit in units["units"]:
                stats[unit["title"]] += len(unit["questions"]) + int("prompt" in unit)
        print(region, len(papers), "years,", sum(map(len,catalog.values())), "sections,", dict(stats))


if __name__ == "__main__":
    main()
