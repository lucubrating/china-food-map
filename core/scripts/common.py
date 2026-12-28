"""Shared helpers for the import and build scripts. Standard library only."""
import json
import os
import re
import sys
import unicodedata

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
CORE_DATA = os.path.join(ROOT, "core", "data")  # what any map has: places, boundaries, conversion, texts
TOPIC_DATA = os.path.join(ROOT, "topic", "data")  # what this map is about
BUILT_DIR = os.path.join(ROOT, "built")  # what the page loads, written by the build
DOWNLOADS_DIR = os.path.join(ROOT, "research", "downloads")

HAN = re.compile("[㐀-鿿\U00020000-\U0003ffff]")  # a Chinese character
SYLLABLES = re.compile(r"[a-zü]+( [a-zü]+)*")  # a name's reading, toneless pinyin

# Province-level units: (division code, full name, short name, English name).
# Codes follow GB/T 2260; region ids in the data are written as "cn:<code>".
PROVINCES = [
    ("110000", "北京市", "北京", "Beijing"),
    ("120000", "天津市", "天津", "Tianjin"),
    ("130000", "河北省", "河北", "Hebei"),
    ("140000", "山西省", "山西", "Shanxi"),
    ("150000", "内蒙古自治区", "内蒙古", "Inner Mongolia"),
    ("210000", "辽宁省", "辽宁", "Liaoning"),
    ("220000", "吉林省", "吉林", "Jilin"),
    ("230000", "黑龙江省", "黑龙江", "Heilongjiang"),
    ("310000", "上海市", "上海", "Shanghai"),
    ("320000", "江苏省", "江苏", "Jiangsu"),
    ("330000", "浙江省", "浙江", "Zhejiang"),
    ("340000", "安徽省", "安徽", "Anhui"),
    ("350000", "福建省", "福建", "Fujian"),
    ("360000", "江西省", "江西", "Jiangxi"),
    ("370000", "山东省", "山东", "Shandong"),
    ("410000", "河南省", "河南", "Henan"),
    ("420000", "湖北省", "湖北", "Hubei"),
    ("430000", "湖南省", "湖南", "Hunan"),
    ("440000", "广东省", "广东", "Guangdong"),
    ("450000", "广西壮族自治区", "广西", "Guangxi"),
    ("460000", "海南省", "海南", "Hainan"),
    ("500000", "重庆市", "重庆", "Chongqing"),
    ("510000", "四川省", "四川", "Sichuan"),
    ("520000", "贵州省", "贵州", "Guizhou"),
    ("530000", "云南省", "云南", "Yunnan"),
    ("540000", "西藏自治区", "西藏", "Tibet"),
    ("610000", "陕西省", "陕西", "Shaanxi"),
    ("620000", "甘肃省", "甘肃", "Gansu"),
    ("630000", "青海省", "青海", "Qinghai"),
    ("640000", "宁夏回族自治区", "宁夏", "Ningxia"),
    ("650000", "新疆维吾尔自治区", "新疆", "Xinjiang"),
    ("710000", "台湾省", "台湾", "Taiwan"),
    ("810000", "香港特别行政区", "香港", "Hong Kong"),
    ("820000", "澳门特别行政区", "澳门", "Macau"),
]

# Names that official lists use for a province-level unit but that are not its own name.
PROVINCE_ALIASES = {"新疆生产建设兵团": "650000", "兵团": "650000"}


def province_code(text):
    """Return the division code of the province-level unit named at the start of `text`, or None."""
    text = re.sub(r"\s+", "", text or "")
    for alias, code in PROVINCE_ALIASES.items():
        if text.startswith(alias):
            return code
    for code, full, short, _en in PROVINCES:
        if text.startswith(full) or text.startswith(short):
            return code
    return None


def mend_marks(text):
    """A source's text with the degree and minute marks its own encoding lost put back.

    They come as "?" or a character of no meaning: 北纬34?40' is 34°40', 109°45?06" is 109°45′06".
    """
    text = text.replace("\ue78e", "°")
    text = re.sub(r"\?(?=°)|(?<=[径经纬至])\?(?=\d)", "", text)  # one too many: 35?°26ˊ, 北纬?42°06′
    text = re.sub(r"(?<=\d)\?(?=\d+['′ˊ])", "°", text)
    return re.sub(r"(°\d+)\?", r"\1′", text)


def region_id(code):
    return "cn:%s" % code


def read_json(path):
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


def write_json(path, value):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(value, fh, ensure_ascii=False, indent=2)
        fh.write("\n")
    return path


def fail_on(problems):
    """Stop the build and say what is wrong, if anything is."""
    if problems:
        for problem in problems[:30]:
            print("  ! " + problem)
        sys.exit("build failed: %d data problem(s)" % len(problems))


def read_texts():
    """The interface's texts: core/data/text.json, which any map has, with those of its topic (topic/data/text.json).
    A topic's text takes the place of a general one of the same key."""
    source = read_json(os.path.join(CORE_DATA, "text.json"))
    own = read_json(os.path.join(TOPIC_DATA, "text.json"))
    return dict(source, text=dict(source["text"], **own["text"]))


def chinese_strings(value, into):
    """Add to the set `into` every text inside `value` that has a Chinese character in it.

    The page converts the same texts, found the same way: every text that is a value in a file
    it loads. Keys are never converted.
    """
    if isinstance(value, str):
        if HAN.search(value):
            into.add(value)
    elif isinstance(value, dict):
        for inner in value.values():
            chinese_strings(inner, into)
    elif isinstance(value, (list, tuple)):
        for inner in value:
            chinese_strings(inner, into)
    return into


def problem_with_also(others, reading):
    """What is wrong with `others`, the other readings of a name whose reading is `reading`, or ""."""
    if not isinstance(others, list) or not others:
        return "are not a list"
    if not all(isinstance(one, str) and SYLLABLES.fullmatch(one) for one in others):
        return "are not toneless syllables"
    if len(set(others)) != len(others) or reading in others:
        return "repeat a reading"
    return ""


def fold(text):
    """A name as search compares it, as fold() in core/js/app.js does for letters: lower case, without
    accents, spaces, apostrophes, full stops, hyphens or quotation marks, and v as u. The two must change together:
    build_search.py leaves out a name that folds to the place's English name here, which search must
    then find by that English name."""
    text = unicodedata.normalize("NFD", text.lower())
    text = "".join(char for char in text if not unicodedata.combining(char))
    return re.sub(r"[\s'’.\-\"“”‘「」『』]", "", text.replace("v", "u"))
