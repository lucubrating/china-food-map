#!/usr/bin/env python3
"""Read the product notices of the former quality inspection administration (2005 to 2018).

Source: research/downloads/cnipa-gi-notices/aqsiq/index.json, which lists each notice's number,
title and PDF (the notices as the office's product search serves them). The PDFs carry text.

A notice comes in one of three layouts:
  one product, origin rules (2005 to 2007): "对X实施原产地域(产品)保护", then "一、(地域)保护范围"
  one product (2006 and after): "对X实施地理标志产品保护", then "一、保护范围" or "一、产地范围"
  several products: for each, "一、X" then "（一）保护范围。" or "（一）产地范围。" and its area
The area runs to the next heading. It often starts by repeating the name ("X产地范围为…") or by
citing the government letter that drew it ("…以…提出的范围为准，为…"); both are cut off, so the
area is the text that names the places. There is no applicant.

Left out: notices that change or correct earlier ones, and products from abroad (their notices
say the protection is "在中华人民共和国境内").

Usage, to see what is read:
  python3 -I topic/scripts/aqsiq_notices.py            # a summary and the notices that could not be read
  python3 -I topic/scripts/aqsiq_notices.py 2012-88    # the rows of one notice
"""
import json
import os
import re
import subprocess
import sys

sys.path[:0] = [os.path.join(os.path.dirname(os.path.abspath(__file__)), one) for one in ("", "../../core/scripts")]
from common import DOWNLOADS_DIR, PROVINCES, mend_marks, province_code  # noqa: E402

FOLDER = os.path.join(DOWNLOADS_DIR, "cnipa-gi-notices")
INDEX = os.path.join(FOLDER, "aqsiq", "index.json")
NUMERALS = "一二三四五六七八九十"
NAMED_OTHERWISE = []  # (heading, opening) where a notice spells a name two ways
# Notes a heading adds to a name, which are not part of it: "（以此件为准）" where a later notice
# publishes a product again to correct it, "（扩大产地范围）" where it widens the area.
NAME_NOTES = re.compile(r"（(?:以此件为准|扩大产地范围|扩大保护范围)）$")
# One product named two ways: 2017年第98号 names it 于都梾木果油 in its opening and annex, and
# 2017年第108号 publishes it again as 于都梾木油, "以此件为准".
SAME = {"于都梾木果油": "于都梾木油"}
# Characters a notice's PDF does not carry as text, put back by notice: 2014年第13号 writes 文㞧鲤
# and 文㞧鲩, but its text layer drops 㞧. Others print "?" for it: 埇桥区 of 宿州市 in 2005年第121号,
# and 崾崄乡 of 黄龙县 in 2005年第209号.
DROPPED = {
    "2014-13": [("文鲤", "文㞧鲤"), ("文鲩", "文㞧鲩")],
    "2005-121": [("宿州市?桥区", "宿州市埇桥区")],
    "2005-209": [("崾?等8个乡镇", "崾崄等8个乡镇")],
}

SECTION = re.compile(r"(?:^|。|）|\))([" + NUMERALS + r"]{1,3})、([^。]{2,60}?)（一）(?:地域)?(?:产地|保护)范围[。：:]?(.*?)（[二三]）")
SINGLE_AREA = re.compile(r"一、(?:地域)?(?:原产地域)?(?:产地|保护)范围[。：:]?(.*?)二、")
SINGLE_NAME = re.compile(r"对([^对，。]{2,60}?)实施(?:国家)?(?:地理标志产品|地理标志|原产地域产品|原产地域)保护")
# The opening sentence names every product the notice approves: "组织专家对A、B、C(等|共)N个…保护申请".
OPENING = re.compile(r"(?:组织专家|组织了|通过了)对(.+?)(?:(?:等|共)?(\d+)个)?(?:国家)?(?:地理标志|原产地域)(?:产品)?(?:保护)?(?:申请|的申请)")
COUNT = re.compile(r"等(\d+)个")


def notice_key(coding):
    m = re.match(r"(\d{4})年?第?(\d+)号", coding.replace(" ", ""))
    return "%s-%s" % m.groups() if m else None


def text_of(path):
    text = subprocess.run(["pdftotext", path, "-"], capture_output=True, text=True, check=True).stdout
    text = re.sub(r"[—-]\s*\d+\s*[—-]", "", text)  # page numbers
    # A character the notice could not type, written as its two parts: 䢺 (䢺江镇 of 大邑县) as 出阝.
    text = re.sub(r"出\s*阝", "䢺", text)
    return mend_marks(re.sub(r"\s+", "", text))


def first_province(text):
    """The full name of the province named first in `text`, or ""."""
    found = [(text.find(full), full) for _code, full, _short, _en in PROVINCES if full in text]
    return min(found)[1] if found else ""


def numeral(value):
    """一 to 99 in Chinese numerals, as written in the section headings."""
    if value == "十":
        return 10
    if "十" in value:
        tens, _, units = value.partition("十")
        return (NUMERALS.index(tens) + 1 if tens else 1) * 10 + (NUMERALS.index(units) + 1 if units else 0)
    return NUMERALS.index(value) + 1


def clean_area(name, area):
    area = area.strip("。；;，,")
    # "X地理标志产品保护范围为…", "X产地范围为…", "X原产地域范围以…为准，为…"
    area = re.sub(r"^" + re.escape(name) + r"(?:地理标志产品|原产地域产品|原产地域)?(?:的)?(?:保护)?(?:产地|地域|保护)?范围(?:为|是)?", "", area)
    # "以…人民政府《…》提出的范围为准，为…": the places follow the last "为准，为"
    m = re.search(r"为准[，,、]?(?:即|为)(.*)$", area)
    if m:
        area = m.group(1)
    return re.sub(r"^为", "", area.strip("。；;，,"))


def split_names(listed):
    """Names separated by 、, keeping a 、 inside brackets: 增城迟菜心（增城菜心、增城高脚菜心）."""
    names, depth, current = [], 0, ""
    for char in listed:
        depth += char in "（(" and 1 or char in "）)" and -1 or 0
        if char in "、，," and depth == 0:
            names.append(current)
            current = ""
        else:
            current += char
    return [n for n in names + [current] if n]


def opening_names(text, title):
    """The products a notice approves, from its opening sentence, else its title; and the count stated."""
    m = OPENING.search(text[:3000])
    if m:
        return split_names(m.group(1)), int(m.group(2)) if m.group(2) else None
    m = SINGLE_NAME.search(title) or SINGLE_NAME.search(text)
    names = split_names(m.group(1)) if m else []
    if names:
        names[-1] = COUNT.split(names[-1])[0]
    count = COUNT.search(title.replace(" ", ""))
    return names, int(count.group(1)) if count else None


def read_notice(entry):
    """(rows, reason): rows as the product importer takes them, or a reason the notice is left out."""
    title = entry["name"]
    if any(word in title for word in ("变更", "修改", "调整", "更正", "撤销", "注销")):
        return [], "changes an earlier notice"
    text = text_of(os.path.join(FOLDER, entry["file"]))
    for dropped, full in DROPPED.get(notice_key(entry["coding"]), []):
        text = text.replace(dropped, full)
    if re.search(r"在中华人民共和国(?:境内)?(?:注册|实施)|谅解备忘录|在我国注册", text[:1500]):
        return [], "a product from abroad"
    names, count = opening_names(text, title)
    if count and len(names) != count:
        return [], "the opening names %d products, and says %d" % (len(names), count)
    # Each section keeps the text that follows its area, which names the province where the area
    # does not ("可向陕西省商洛市质量技术监督局提出…").
    sections = [(numeral(m.group(1)), m.group(2), m.group(3), text[m.start():m.end() + 800]) for m in SECTION.finditer(text)]
    if sections:
        # Keep the run 一, 二, 三… from the start; a later 一 begins the annexes. A section for a
        # product the opening does not name (a correction to an earlier notice) is skipped.
        run = []
        for section in sections:
            if run and section[0] <= run[-1][0]:
                break
            run.append(section)
        if names and len(run) != len(names):
            # A section for a product the opening does not name (a correction to an earlier notice).
            run = [section for section in run if section[1] in names]
        if names and len(run) != len(names):
            # A heading that lacks "（一）产地范围" (2014年第44号: "六、丹江口鳙鱼丹江口鳙鱼产地范围为…").
            body = text[text.find("一、"):]
            for n in names:
                if n not in [section[1] for section in run]:
                    m = re.search(re.escape(n) + r"(?:（一）)?" + re.escape(n) + r"?(?:地理标志产品)?(?:产地|保护)范围[。：:]?(.*?)（[二三]）", body)
                    if m:
                        run.append((names.index(n) + 1, n, m.group(1), body[m.start():m.end() + 800]))
            run.sort()
        if names and len(run) != len(names):
            missing = [n for n in names if n not in [section[1] for section in run]]
            return [], "no section for %s" % "、".join(missing)
        # Where the heading and the opening spell a name differently (于都梾木油, 于都梾木果油), the
        # heading is kept: it heads the product's own section.
        # Where the heading and the opening spell a name differently, the one the annex's title uses
        # is kept (扯篼子花生, not the heading's 扯蔸子花生), else the heading (彭阳红梅, as its annex).
        rows = []
        for index, (no, name, area, context) in enumerate(run):
            listed = NAME_NOTES.sub("", names[index]) if index < len(names) else name
            plain = NAME_NOTES.sub("", name)
            if plain != listed:
                chosen = listed if listed + "质量技术要求" in text and plain + "质量技术要求" not in text else plain
                NAMED_OTHERWISE.append((plain, listed, chosen))
                plain = chosen
            rows.append({"seq": str(no), "name": SAME.get(plain, plain), "area": clean_area(name, area), "context": context})
    else:
        area = SINGLE_AREA.search(text)
        if len(names) != 1 or not area:
            return [], "no product section found (names %s)" % "、".join(names)
        name = NAME_NOTES.sub("", names[0])
        rows = [{"seq": "1", "name": SAME.get(name, name), "area": clean_area(names[0], area.group(1)), "context": text[:3000]}]
    # Notices issued under the rules for products of designated origin, before the rules for
    # geographical indication products took over in 2005, say so in their opening.
    # (A later notice can quote a government letter that still asks for 原产地域保护.)
    scheme = "origin" if "地理标志产品保护规定" not in text[:300] and re.search(r"实施原产地域(?:产品)?保护", text[:1500]) else ""
    for row in rows:
        if scheme:
            row["scheme"] = scheme
        # The text after the area, which says where to apply for the mark, names the area's own
        # province; the area itself can name a neighbour first (鸿茅药酒: "…南至山西省左云县…").
        context = row.pop("context")
        after = context[context.find(row["area"]) + len(row["area"]):] if row["area"] in context else context
        # A sentence after the area that an earlier notice is repealed (贺兰山东麓葡萄酒: "2003年国家质量
        # 监督检验检疫总局第32号公告废止") is the product's remark, as in CNIPA's tables.
        repealed = REPEALED.search(row["area"])
        remark = repealed.group(1) if repealed else ""
        if repealed:
            row["area"] = row["area"][:repealed.start()]
        row.update({"province": row["area"] if province_code(row["area"]) else first_province(after) or first_province(context),
                    "applicant": "", "remark": remark})
    return rows, None


REPEALED = re.compile(r"(\d{4}年[^。]*?第\d+号公告废止)。?$")


def notices():
    """Every notice in the index: (key, year, entry, rows, reason)."""
    with open(INDEX, encoding="utf-8") as fh:
        index = json.load(fh)
    for entry in index:
        key = notice_key(entry["coding"])
        rows, reason = read_notice(entry)
        yield key, int(key[:4]) if key else None, entry, rows, reason


def main():
    wanted = sys.argv[1] if len(sys.argv) > 1 else None
    total, left = 0, {}
    for key, year, entry, rows, reason in notices():
        if wanted:
            if key == wanted:
                print(entry["name"], reason or "")
                for row in rows:
                    print(" ", row["seq"], row["name"], "|", row["area"][:120])
            continue
        total += len(rows)
        if reason:
            left.setdefault(reason.split(" (")[0] if reason.startswith("no product") else reason, []).append(key)
    if not wanted:
        print("products read:", total)
        for heading, listed, chosen in NAMED_OTHERWISE:
            print("named otherwise: heading %s, opening %s, kept %s" % (heading, listed, chosen))
        for reason, keys in sorted(left.items(), key=lambda item: -len(item[1])):
            print("left out, %s: %d (%s)" % (reason, len(keys), ", ".join(keys[:12])))


if __name__ == "__main__":
    main()
