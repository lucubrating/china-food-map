"""The kinds of food, and how entries are sorted into them.

FAMILIES is a tree of two levels, shared by heritage, farm systems, products and Agri-GIs: families
(Meat) and the kinds in them (Pork, Beef). Kinds are small, one food or a few alike, so that the
figures of the food statistics, which draw their lines in different places, can be made by adding
whole kinds. An entry has the smallest kinds that fit ("kinds", a list: nearly always one), never a
family. A farm system, and a heritage entry about growing, catching or gathering food, has a way of
farming instead ("farmingWays", a list of FARMING: as yet always one, but a system that is two ways at
once may have both). Its kinds would be what it produces: they are left empty
for now, and the page shows them as a row of their own once they are filled in.

A product name is a place followed by a product word: 五常大米, 洛川苹果, 西湖龙井. The place
comes first, so the kind is read from the end of the name. Each kind below lists name endings;
the longest ending that fits wins, which lets 核桃 (a nut) beat 桃 (a fruit) and 腐乳 beat 乳.

An ending is listed only where it says the kind. 茶 alone does not say which type of tea, so a tea
whose name gives no type has to be looked up. A few endings stand for the likeliest kind, and the
others are set by hand: 羊肉 is mutton unless the notice or the page speaks of goats.

CUISINES is a third tree, the regional cuisines and their branches. An entry of a cuisine has the
smallest that fits in "cuisines", a list: a branch, or the cuisine where no branch is named. Most
entries have none.

What the endings get wrong or cannot place is set by hand in topic/data/overrides/kinds.json: products
and Agri-GIs by title, heritage and farm systems, whose names do not end in a product, by id; and
the cuisines of every entry, by id.
After changing either file, write the kinds into the records in data/, then build:

    python3 topic/scripts/kinds.py            list how the records sort, and what no rule places
    python3 topic/scripts/kinds.py --write    put the kinds into the records
"""
import glob
import os
import re
import sys

sys.path[:0] = [os.path.join(os.path.dirname(os.path.abspath(__file__)), one) for one in ("", "../../core/scripts")]
from common import TOPIC_DATA, read_json, write_json  # noqa: E402

# Families and kinds in the order the page lists them, each kind with its number. Their names are in
# topic/data/text.json (kind.family.meat, kind.pork).
#
# A kind's number is the id its page's address carries, always written with four digits:
# collection=kind:1544 for Pears. Numbers run from 1 to 9999 in blocks of 500, one for each family
# (grain 1-500, veg 501-1000 ...; 8001-8500 and 9501-9999 are free), and none ends in 00. They leave
# room after each kind, more after a larger or more mixed one, so that a kind divided later can give
# its parts numbers beside its own. A number is given once and never changes or goes to another kind;
# a kind that moves to another family keeps it, and is named in MOVED. A new kind takes a free number
# in its family's block. A kind that is taken away goes into FORMER, with the kind that took its
# entries. The build checks all of this, for kinds and ways alike (_numbered).
FAMILIES = {
    "grain": {"rice": 1, "foxtail-millet": 17, "buckwheat": 26, "maize": 32, "wheat": 37, "barley": 41, "oats": 45, "sorghum": 49,
              "other-millet": 52, "coix": 56, "soybean": 85, "mung-bean": 91, "broad-bean": 95, "kidney-bean": 98,
              "adzuki-bean": 102, "pea": 105, "chickpea": 107, "potato": 118, "sweet-potato": 126, "yam": 133, "taro": 140,
              "konjac": 146, "kudzu": 150, "silverweed": 154, "other-tuber": 157},
    "veg": {"chinese-cabbage": 501, "cabbage": 505, "choy-sum": 512, "mustard": 518, "bok-choy": 524, "celery": 535,
            "water-spinach": 540, "lettuce": 542, "coriander": 546, "watercress": 548, "spinach": 550, "crown-daisy": 552,
            "garlic": 560, "chinese-onion": 568, "chinese-chive": 574, "onion": 579, "rakkyo": 587, "ginger": 602, "radish": 608,
            "carrot": 614, "turnip": 619, "burdock": 624, "chinese-artichoke": 627, "lotus-root": 636, "water-bamboo": 643, "water-chestnut": 646,
            "water-caltrop": 649, "water-shield": 651, "arrowhead": 653, "cattail": 655, "water-snowflake": 657, "bamboo": 668,
            "daylily": 674, "chinese-toon": 679, "asparagus": 683, "lily": 686, "chilli": 698, "tomato": 709, "fresh-bean": 714,
            "eggplant": 720, "cucumber": 733, "wax-gourd": 736, "luffa": 739, "bitter-gourd": 741, "chayote": 743,
            "spaghetti-squash": 745, "pumpkin": 747, "wild-vegetable": 754, "other-vegetable": 764},
    "mushroom": {"wood-ear": 1001, "shiitake": 1007, "bamboo-fungus": 1012, "white-fungus": 1015, "farmed-mushroom": 1017,
                 "wild-mushroom": 1037},
    "fruit": {"mandarin": 1501, "pomelo": 1510, "orange": 1517, "kumquat": 1524, "lemon": 1527, "pear": 1544, "apple": 1555,
              "loquat": 1564, "hawthorn": 1569, "quince": 1573, "crabapple": 1576, "peach": 1596, "cherry": 1606, "plum": 1613,
              "apricot": 1619, "mei": 1625, "grape": 1644, "jujube": 1653, "kiwifruit": 1662, "persimmon": 1668,
              "pomegranate": 1673, "fig": 1678, "strawberry": 1695, "blueberry": 1701, "mulberry": 1705, "raspberry": 1708,
              "sea-buckthorn": 1712, "ground-cherry": 1714, "roxburgh-rose": 1716, "lychee": 1726, "bayberry": 1732, "mango": 1737,
              "longan": 1741, "banana": 1744, "pineapple": 1747, "dragon-fruit": 1749, "passion-fruit": 1751, "chinese-olive": 1753, "olive": 2078,
              "wampee": 1757, "coconut": 1759, "papaya": 1761, "tropical-fruit": 1763, "watermelon": 1779, "muskmelon": 1788,
              "other-fruit": 1809},
    "nut": {"walnut": 2001, "chestnut": 2009, "ginkgo": 2015, "pine-nut": 2019, "torreya": 2022, "hazelnut": 2025, "hickory": 2028,
            "almond": 2030, "other-nut": 2034, "peanut": 2050, "melon-seed": 2058, "sunflower": 2066, "flaxseed": 2069,
            "rapeseed": 2072, "sesame": 2075, "other-oilseed": 2080, "lotus-seed": 2096, "gorgon-nut": 2101},
    "oil": {"camellia-oil": 2501, "flax-oil": 2507, "sesame-oil": 2510, "rapeseed-oil": 2512, "olive-oil": 2514, "other-oil": 2516,
            "animal-fat": 2528, "butter": 2530},
    "meat": {"pork": 3001, "sheep": 3013, "goat": 3023, "beef": 3032, "yak": 3040, "chicken": 3066, "duck": 3077, "goose": 3084,
             "pigeon": 3090, "rabbit": 3109, "donkey": 3112, "camel": 3115, "deer": 3117, "other-meat": 3119},
    "egg": {"chicken-egg": 3501, "duck-egg": 3505, "salted-egg": 3513, "century-egg": 3515},
    "dairy": {"cow-milk": 4001, "yak-milk": 4005, "goat-milk": 4007, "cheese": 4014},
    "fish": {"carp": 4501, "bighead-carp": 4507, "grass-carp": 4513, "crucian": 4517, "salmon": 4521, "culter": 4528,
             "mandarin-fish": 4532, "catfish": 4535, "silver-carp": 4538, "icefish": 4541, "eel": 4544, "loach": 4546, "snakehead": 4549,
             "black-carp": 4551, "other-freshwater-fish": 4553, "marine-fish": 4574, "fish-product": 4589, "mitten-crab": 4601,
             "shrimp": 4607, "sea-crab": 4616, "crayfish": 4623, "clam": 4635, "oyster": 4646, "abalone": 4650, "snail": 4653,
             "scallop": 4658, "razor-clam": 4663, "octopus": 4665, "softshell-turtle": 4676, "sea-cucumber": 4681,
             "salamander": 4685, "turtle": 4688, "marine-worm": 4693, "jellyfish": 4697, "sea-urchin": 4699, "aquatic-animal": 4702,
             "seaweed": 4714, "freshwater-algae": 4720},
    "sugar": {"sweet": 5001, "sugarcane": 5010, "sugar": 5016, "sugar-beet": 5019, "honey": 5027, "bee-product": 5036},
    "condiment": {"sichuan-pepper": 5501, "fennel-cumin": 5508, "anise-cassia": 5513, "pepper": 5519, "chenpi": 5521,
                  "other-spice": 5523, "vinegar": 5536, "salt": 5541, "bean-paste": 5545, "fermented-tofu": 5552, "soy-sauce": 5555,
                  "douchi": 5558, "seafood-sauce": 5561, "pickle": 5575},
    "tea": {"green-tea": 6001, "black-tea": 6017, "oolong": 6025, "dark-tea": 6031, "yellow-tea": 6040, "scented-tea": 6044,
            "white-tea": 6047, "other-tea": 6050, "milk-tea": 6072, "herbal-tea": 6081, "medicinal-tea": 6092},
    "alcohol": {"baijiu": 6501, "infused-liquor": 6512, "huangjiu": 6529, "wine": 6540, "beer": 6548, "hops": 5517},
    "drink": {"water": 7001, "coffee": 7010, "juice": 7014},
    "herb": {"goji": 7501, "schisandra": 7505, "forsythia": 7508, "gardenia": 7511, "trichosanthes": 7514, "cornus": 7517,
             "zhiqiao": 7519, "amomum": 7521, "juhong": 7523, "yizhi": 7525, "evodia": 7527, "fupenzi": 7529, "monk-fruit": 7531,
             "honey-locust": 7533, "buddhas-hand": 7535, "chebula": 7537, "sour-jujube-seed": 7539, "areca": 7541,
             "cistanche": 7552, "mugwort": 7555, "cynomorium": 7558, "selfheal": 7560, "stevia": 7562, "jewel-orchid": 7564,
             "touhualiao": 7566, "jiaogulan": 7568, "dandelion": 7570, "mesona": 7572, "sarcandra": 7574, "xihuangcao": 7576,
             "rabdosia": 7578, "andrographis": 7580, "sweet-wormwood": 7582, "blumea": 7584, "perilla": 7586, "clinopodium": 7588,
             "hedyotis": 7590, "plume-poppy": 7592, "penthorum": 7594, "mulberry-leaf": 7596, "erigeron": 7598, "mint": 7601,
             "epimedium": 7603, "apocynum": 7605, "dendrobium": 7614, "eucommia": 7619, "magnolia-bark": 7622, "acanthopanax": 7625,
             "phellodendron": 7627, "uncaria": 7629, "dictamnus": 7631, "borneol": 7633, "chinese-gall": 7635, "gastrodia": 7644,
             "astragalus": 7649, "codonopsis": 7653, "ginseng": 7657, "pinellia": 7661, "danshen": 7665, "huangjing": 7668,
             "rhubarb": 7671, "fritillary": 7674, "coptis": 7677, "bupleurum": 7680, "danggui": 7683, "platycodon": 7686,
             "duhuo": 7689, "mingshen": 7691, "niuxi": 7693, "morinda": 7697, "aconite": 7699, "ophiopogon": 7702, "qinjiao": 7704,
             "peony-root": 7706, "peony-bark": 7708, "heshouwu": 7710, "bletilla": 7712, "scutellaria": 7714, "licorice": 7716,
             "paris": 7718, "angelica-dahurica": 7720, "baizhu": 7722, "cangzhu": 7724, "figwort": 7726, "gentian": 7728,
             "niudali": 7730, "polygala": 7732, "sanyeqing": 7734, "asarum": 7736, "yujin": 7738, "peucedanum": 7740,
             "glehnia": 7742, "yuzhu": 7744, "taizishen": 7746, "yinchaihu": 7748, "aster-root": 7750, "belamcanda": 7752,
             "knotweed": 7754, "shield-yam": 7756, "sophora-root": 7758, "lindera": 7760, "yanhusuo": 7762, "xiatianwu": 7764,
             "dipsacus": 7766, "saposhnikovia": 7768, "alisma": 7770, "acorus": 7772, "baishouwu": 7774, "chuanxiong": 7776,
             "notoginseng": 7778, "rehmannia": 7780, "typhonium": 7782, "arisaema": 7784, "rhodiola": 7786, "ornithogalum": 7788,
             "chrysanthemum": 7806, "honeysuckle": 7811, "rose": 7815, "other-flower": 7818, "lingzhi": 7831, "poria": 7835,
             "zhuling": 7837, "cordyceps": 7839, "animal-medicine": 7846},
    "prepared": {"noodles": 8501, "rice-noodles": 8511, "glass-noodles": 8515, "root-starch": 8519, "bread": 8529, "dumpling": 8537,
                 "rice-cake": 8551, "pastry": 8561, "mooncake": 8569, "western-pastry": 8572, "tofu": 8581, "preserved-fruit": 8599,
                 "dried-vegetable": 8610, "snack": 8622},
    "culture": {"cuisine": 9001, "dish": 9010, "custom": 9020, "tea-custom": 9027},
}
FORMER = {}  # former number: the kind that took its entries
MOVED = {"olive": "nut", "hops": "condiment"}  # a kind in another family than the block its number is in: that family
KINDS = [kind for kinds in FAMILIES.values() for kind in kinds]
FAMILY_OF = {kind: family for family, kinds in FAMILIES.items() for kind in kinds}
NUMBER_OF = {kind: number for kinds in FAMILIES.values() for kind, number in kinds.items()}
# Ways of farming (farming.terraces), in families (farming.family.cropping): the five sectors of
# farming, forestry, animal husbandry, sideline production and fishery (农林牧副渔) of the national
# statistics before 1993. Four of them are those of the national classification of industries
# (GB/T 4754-2017, section A), which has silkworms and bees under animal husbandry. Sideline
# production (副业) took the hunting, the gathering of wild plants and the farm households' and
# villages' own industry; salt making is mining in today's classification. A way whose systems join
# two sectors goes where what defines it lies: dyke-ponds (fish ponds with dykes of mulberry, cane or
# fruit) under fishery, rice-fish under crop farming. Heritage entries that their registers file as
# folk customs (民俗) have a customs way in their sector; the only gathering entry is one of them.
# Family ids are never ways' ids.
#
# Each way has a number, which is its page's id (farming:1) and which the address writes with three
# digits (collection=farming:001), as a kind's with four. Each sector has a block of 100 (crop farming 1-99,
# forestry 101-199, animal husbandry 201-299, sideline production 301-399, fishery 401-499;
# 501-999 are free), so the hundreds name the sector, and none ends in 00. They leave room after
# each way, more after one with more entries (3 up to 5 entries, 5 up to 15, 8 up to 40, 12 above),
# so that a way divided later can give its parts numbers beside its own. A number is given once and
# never changes or goes to another way; a way that moves to another sector keeps it, and is named in
# FARMING_MOVED. A new way takes a free number in its sector's block. A way that is taken away goes
# into FARMING_FORMER, with the way that took its entries.
FARMING_FAMILIES = {
    "cropping": {"terraces": 1, "irrigation": 6, "polders": 11, "rice-fish": 16, "rotation": 21, "dryland": 26,
                 "mountain": 31, "rice": 34, "crops": 42, "vegetables": 47, "water-crops": 52, "orchards": 55,
                 "tea-gardens": 67, "flowers": 75, "herbs": 80, "customs": 88},
    "forestry": {"forest": 101, "understorey": 106},
    "husbandry": {"grazing": 201, "livestock": 206, "sericulture": 211, "apiculture": 216},
    "sideline": {"gathering": 301, "salt-making": 304},
    "fishery": {"dyke-ponds": 401, "aquaculture": 404, "fishing": 409, "fishing-customs": 412},
}
FARMING_FORMER = {}  # former number: the way that took its entries
FARMING_MOVED = {}  # a way in another sector than the block its number is in: that sector
FARMING = [farming_way for farming_ways in FARMING_FAMILIES.values() for farming_way in farming_ways]
FARMING_FAMILY_OF = {farming_way: family for family, farming_ways in FARMING_FAMILIES.items() for farming_way in farming_ways}
FARMING_NUMBER_OF = {farming_way: number for farming_ways in FARMING_FAMILIES.values() for farming_way, number in farming_ways.items()}
assert not set(FARMING_FAMILIES) & set(FARMING) and len(FARMING) == len(set(FARMING))
# What a product that is not food has in place of a kind. The build leaves it off the map.
NOT_FOOD = "not-food"

ENDINGS = {
    "rice": "米 大米 香米 贡米 稻 水稻 稻米 稻谷 糯 糯米 粳 香粳 赤禾",
    "wheat": "麦 小麦 面粉 小麦粉",
    "maize": "玉米 苞米 苞谷",
    "foxtail-millet": "小米 谷子",
    "buckwheat": "荞 荞麦 苦荞 苦荞麦 荞米 苦荞米",
    "barley": "大麦 青稞 元麦 糌粑",
    "coix": "薏米 薏仁 薏仁米 薏苡 薏苡仁 苡仁 米仁 苡仁米",
    "oats": "莜麦 燕麦 燕麦米 莜面",
    "sorghum": "高粱",
    "other-millet": "黍 黍子 糜子 黄米 龙爪稷",
    "soybean": "大豆 黄豆 青豆 毛豆 黑豆",
    "mung-bean": "绿豆",
    "broad-bean": "蚕豆",
    "kidney-bean": "芸豆",
    "adzuki-bean": "红豆 红小豆 赤豆",
    "pea": "豌豆",
    "chickpea": "鹰嘴豆",
    "potato": "马铃薯 洋芋 土豆 山药蛋",
    "sweet-potato": "红薯 甘薯 番薯 地瓜 白薯 紫薯 甘藷 苕 红苕 蜜薯 山芋",
    "yam": "山药 淮山 怀山 怀山药 淮山药 雪薯 姜薯 大薯 脚板薯 脚板苕",
    "taro": "芋 芋头 芋艿 艿 香芋 毛芋 子芋",
    "konjac": "魔芋",
    "kudzu": "葛 粉葛 葛根",
    "silverweed": "蕨麻",
    "other-tuber": "木薯 雪莲果 菊芋 旱藕 芭蕉芋",
    "chinese-cabbage": "大白菜 白菜",
    "cabbage": "西兰花 菜花 花菜 花椰菜 松花菜 甘蓝 包菜 莲花菜",
    "choy-sum": "菜心 薹 菜薹 菜苔",
    "water-spinach": "蕹菜 空心菜",
    "bok-choy": "青菜",
    "coriander": "香菜 芫荽",
    "watercress": "西洋菜",
    "spinach": "菠菜",
    "crown-daisy": "茼蒿",
    "mustard": "芥菜 雪菜 儿菜 青菜头",
    "lettuce": "生菜 莴苣 莴笋",
    "celery": "芹 芹菜",
    "chinese-toon": "椿 香椿",
    "garlic": "蒜 大蒜 蒜头 蒜薹 蒜苔 蒜苗",
    "chinese-chive": "韭 韭菜 韭黄",
    "chinese-onion": "葱 大葱 香葱",
    "onion": "圆葱 洋葱 红葱头",
    "rakkyo": "藠头 藠",
    "ginger": "姜",
    "radish": "卜",
    "carrot": "胡萝卜",
    "turnip": "芜菁 芫根 恰玛古 卜留克",
    "burdock": "牛蒡",
    "chinese-artichoke": "甘露子 草石蚕 宝塔菜 螺丝菜 芋环 地环",
    "lotus-root": "藕 莲藕 藕带 九眼莲",
    "water-bamboo": "茭白",
    "water-chestnut": "荸荠 马蹄",
    "water-caltrop": "菱 菱角",
    "water-shield": "莼 莼菜",
    "arrowhead": "慈姑 茨菇",
    "cattail": "蒲菜",
    "water-snowflake": "野莲",
    "bamboo": "笋 竹笋 冬笋 春笋",
    "asparagus": "芦笋",
    "lily": "百合",
    "daylily": "黄花 黄花菜 金针菜",
    "chilli": "椒 辣椒 柿子椒",
    "tomato": "番茄 西红柿 圣女果",
    "eggplant": "茄 茄子",
    "cucumber": "黄瓜",
    "wax-gourd": "冬瓜",
    "luffa": "丝瓜",
    "bitter-gourd": "苦瓜",
    "chayote": "佛手瓜",
    "spaghetti-squash": "金丝绞瓜 金丝瓜",
    "pumpkin": "南瓜",
    "fresh-bean": "豆角 扁豆 四季豆 豇豆 刀豆 荷兰豆 甜豆 豆芽",
    "wild-vegetable": "荠 荠菜 蕨 蕨菜 藜蒿 芦蒿 蒌蒿 湖蒿 马兰 鱼腥草 折耳根 蘘荷 阳荷 白花菜",
    "other-vegetable": "菜 地参",
    "wood-ear": "耳 木耳 黑木耳",
    "shiitake": "香菇 花菇",
    "wild-mushroom": "松茸 榛蘑 块菌 松露 鸡枞 牛肝菌 羊肚菌",
    "bamboo-fungus": "竹荪 冬荪",
    "white-fungus": "银耳",
    "farmed-mushroom": "菇 蘑 蘑菇 口蘑 菌 菌子 猴头 元蘑",
    "mandarin": "桔 蜜桔 橘 蜜橘 柑 椪柑 芦柑 沃柑 柑橘 柑桔 砂糖橘 桔柚",
    "pomelo": "柚 蜜柚 沙田柚 文旦",
    "orange": "橙 脐橙 冰糖橙",
    "kumquat": "金桔 金橘 金柑 金豆",
    "lemon": "柠檬",
    "apple": "苹果 花牛 红富士",
    "pear": "梨 雪梨 酥梨 香梨 蜜梨 苹果梨 南果梨",
    "grape": "萄 葡萄 提 红提 巨峰 山葡萄 刺葡萄 提子",
    "banana": "蕉 香蕉 芭蕉 粉蕉",
    "peach": "桃 水蜜桃 桃子 蟠桃 油桃 黄桃",
    "plum": "李 李子 布朗",
    "apricot": "杏 杏子 杏梅",
    "mei": "梅 青梅 酥梅 乌梅 果梅 梅子",
    "jujube": "枣 红枣 冬枣 大枣 小枣 长枣",
    "persimmon": "柿 柿子 磨盘柿",
    "lychee": "荔枝 荔 桂味 糯米糍 妃子笑",
    "longan": "眼 龙眼 桂圆",
    "cherry": "樱桃 车厘子",
    "kiwifruit": "猕猴桃 弥猴桃 猕猴桃果",
    "loquat": "枇杷 杷",
    "strawberry": "草莓",
    "bayberry": "杨梅",
    "pomegranate": "榴 石榴 石榴子",
    "hawthorn": "楂 山楂",
    "mango": "芒果",
    "mulberry": "椹 桑椹 葚 桑葚 椹果 桑果",
    "blueberry": "蓝莓",
    "raspberry": "树莓 黑莓",
    "sea-buckthorn": "棘 沙棘",
    "ground-cherry": "娘 菇娘",
    "fig": "无花果",
    "quince": "木瓜",
    "crabapple": "海棠 沙果",
    "roxburgh-rose": "刺梨",
    "pineapple": "菠萝 凤梨",
    "dragon-fruit": "火龙果",
    "passion-fruit": "百香果",
    "chinese-olive": "榄 橄榄 余甘",
    "wampee": "黄皮",
    "coconut": "椰 椰子",
    "papaya": "番木瓜",
    "tropical-fruit": "菠萝蜜 波罗蜜 杨桃 番石榴 番荔枝 莲雾 释迦 红毛丹 榴莲",
    "other-fruit": "果 苹婆 莓 酸角 八月瓜",
    "watermelon": "西瓜 硒砂瓜 崩瓜",
    "muskmelon": "瓜 甜瓜 香瓜 哈密瓜 蜜瓜 白兰瓜 伽师瓜",
    "walnut": "核桃 胡桃 核桃仁",
    "chestnut": "栗 板栗 栗子 甘栗 锥栗",
    "ginkgo": "白果 银杏",
    "pine-nut": "松子 松籽 松仁",
    "torreya": "榧 香榧",
    "hazelnut": "榛 榛子 大榛子",
    "hickory": "山核桃 薄壳山核桃",
    "almond": "杏仁 仁用杏 巴旦木 巴旦杏 巴旦姆",
    "other-nut": "腰果 开心果 夏威夷果 澳洲坚果 坚果 碧根果",
    "peanut": "花生 小花生 花生米 花生仁",
    "melon-seed": "瓜子 瓜籽 打瓜籽",
    "sunflower": "葵 葵花 葵花子 葵花籽 食葵 向日葵",
    "flaxseed": "胡麻 亚麻籽",
    "rapeseed": "油菜籽 油菜",
    "sesame": "芝麻 黑芝麻 白芝麻",
    "olive": "油橄榄",
    "other-oilseed": "籽 火麻 苏麻 苏子 紫苏籽",
    "lotus-seed": "莲子 莲 白莲 子莲 湘莲 莲米",
    "gorgon-nut": "芡实 鸡头米",
    "camellia-oil": "茶油 油茶 山茶油 茶籽油 油茶籽 油茶籽油",
    "flax-oil": "胡麻油 亚麻籽油",
    "sesame-oil": "香油 麻油 芝麻油",
    "rapeseed-oil": "菜油 菜籽油",
    "olive-oil": "橄榄油",
    "other-oil": "油 花生油 大豆油 豆油 核桃油 牡丹籽油 食用油",
    "animal-fat": "猪油 牛油 羊油",
    "butter": "酥油 黄油 奶油",
    "pork": "猪 猪肉 黑猪 黑猪肉 藏猪 香猪 火腿 腿 腊肉 腊肠 香肠 红肠 肠 肉 酱肉 肘 肘子 肘花 猪蹄 蹄 肚 猪头肉 熏肉 腊味",
    "beef": "牛 黄牛 水牛 牛肉 黄牛肉 牛肉干 牛干巴 肥牛 肉牛",
    "yak": "牦牛 牦牛肉",
    "sheep": "羊羔肉 羊 滩羊 绵羊 羊肉 滩羊肉 羊肉干 羔羊 湖羊",
    "goat": "山羊 黑山羊 山羊肉 麻羊",
    "chicken": "鸡 乌鸡 乌骨鸡 土鸡 烧鸡 扒鸡 熏鸡 鸡肉 草鸡",
    "duck": "鸭 板鸭 麻鸭 烤鸭 盐水鸭 酱鸭 鸭肉",
    "goose": "鹅 鹅肉 鹅肝 风鹅 大雁 雁",
    "pigeon": "鸽 鸽子 乳鸽",
    "rabbit": "兔 兔肉",
    "donkey": "驴 驴肉",
    "camel": "驼 骆驼 骆驼肉 双峰驼",
    "deer": "鹿 马鹿 梅花鹿 鹿肉",
    "other-meat": "鹌鹑 鹧鸪 鸵鸟 火鸡 珍珠鸡 珠鸡 竹鼠 马肉 狗肉 狍",
    "chicken-egg": "蛋 鸡蛋 乌鸡蛋 绿壳鸡蛋 土鸡蛋",
    "duck-egg": "鸭蛋 海鸭蛋",
    "salted-egg": "咸鸭蛋 咸蛋",
    "century-egg": "皮蛋 松花蛋 变蛋 松花皮蛋",
    "cow-milk": "牛奶 牛乳 牛奶粉 水牛奶 奶牛 奶水牛",
    "yak-milk": "牦牛奶 牦牛乳 牦牛奶粉",
    "goat-milk": "山羊奶 羊奶 羊乳 羊奶粉 奶山羊",
    "cheese": "乳扇 乳饼 奶酪 奶皮 奶皮子 奶豆腐 奶渣 牛乳饼 奶疙瘩 奶制品",
    "carp": "鲤 鲤鱼 稻花鱼 禾花鱼 田鱼",
    "bighead-carp": "鳙 鳙鱼 花鲢 大头鱼 胖头鱼",
    "silver-carp": "鲢鱼 白鲢",
    "grass-carp": "草鱼 脆肉鲩 鲩",
    "black-carp": "青鱼",
    "crucian": "鲫 鲫鱼",
    "mandarin-fish": "鳜 鳜鱼 桂鱼",
    "snakehead": "乌鳢 乌鱼",
    "salmon": "鲟 鲟鱼 鳟 虹鳟 虹鳟鱼 大马哈鱼 细鳞鱼 狗鱼 鲑 鲑鱼",
    "culter": "鲌 白鱼",
    "fish-product": "鱼圆 鱼糕 鱼子",
    "catfish": "鲶 鲶鱼 鲇鱼 黄颡鱼",
    "icefish": "银鱼",
    "eel": "鳗 鳗鱼",
    "loach": "鳅 泥鳅",
    "other-freshwater-fish": "鱼 鲈 鲈鱼 花鲈 河豚 河鲀 池沼公鱼 罗非鱼 鳊 武昌鱼 江鳕 冷水鱼 鲥鱼 刀鱼 长江刀鱼 鲂 鳡鱼 鳝 黄鳝 鳝鱼",
    "marine-fish": """大黄鱼 黄鱼 小黄鱼 带鱼 鲳 鲳鱼 金鲳鱼 银鲳 鲐鱼 鲅鱼 马鲛鱼 石斑鱼 石斑 东方鲀 多宝鱼 大菱鲆 牙鲆 鳕鱼 黑鲷 真鲷 鲷鱼 鲻鱼 梭鱼 海鲈鱼 海鱼 鳀鱼 舌鳎 半滑舌鳎 海鳗 弹涂鱼 跳鱼 鮸鱼 鳓鱼 鳎 黄姑鱼 咸鱼 黑头鱼
        美国红鱼 沙丁鱼 红鱼 旗鱼""",
    "shrimp": "虾 对虾 大虾 青虾 白虾 海虾 虾米 海米 虾皮 虾仁 明虾 基围虾 虾干 金钩",
    "crayfish": "小龙虾 龙虾",
    "mitten-crab": "蟹 大闸蟹 河蟹 螃蟹 湖蟹 毛蟹 稻田蟹 膏蟹 醉蟹",
    "sea-crab": "梭子蟹 青蟹 三疣梭子蟹 蟹子",
    "clam": "贝 蛤 文蛤 花蛤 蛤蜊 蜊 蚬 黄蚬 蚌 河蚌 蚶 泥蚶 毛蚶 西施舌 蛤仔 杂色蛤",
    "razor-clam": "蛏 蛏子 缢蛏",
    "oyster": "蚝 生蚝 牡蛎 蛎 海蛎 海蛎子 蚝豉",
    "abalone": "鲍 鲍鱼",
    "snail": "螺 田螺 海螺 泥螺",
    "scallop": "扇贝 贻贝 干贝 淡菜 瑶柱",
    "octopus": "乌贼 墨鱼 章鱼 鱿鱼 八带",
    "sea-cucumber": "海参 刺参 辽参",
    "softshell-turtle": "鳖 甲鱼 中华鳖",
    "turtle": "龟 乌龟",
    "salamander": "大鲵 娃娃鱼",
    "jellyfish": "蜇 海蜇",
    "sea-urchin": "海胆",
    "marine-worm": "沙虫 海肠 沙蚕 泥丁",
    "aquatic-animal": "蛙 林蛙 石蛙 棘胸蛙 牛蛙 鱼胶 花胶 鳄鱼",
    "seaweed": "海带 紫菜 海菜 裙带菜 龙须菜 石花菜 苔 藻 苔菜 羊栖菜 江蓠 浒苔 海藻 条斑紫菜 坛紫菜 琼脂",
    "freshwater-algae": "螺旋藻 葛仙米 淡水藻",
    "sugarcane": "蔗 甘蔗 果蔗 糖蔗",
    "sugar": "糖 红糖 黑糖 冰糖 蔗糖 黄糖 片糖",
    "sugar-beet": "甜菜",
    "sweet": "糖果 琼锅糖 麻糖 酥糖 饴糖 花生糖 芝麻糖 牛皮糖 薄荷糖 灶糖 牛轧糖 姜糖 龙须糖 梨膏糖 叮叮糖 关东糖 高粱饴 米花糖 片儿糖",
    "honey": "蜜 蜂蜜 土蜂蜜 洋槐蜜 椴树蜜 荔枝蜜 枣花蜜 槐花蜜 荆花蜜 百花蜜 白蜜 中蜂蜜",
    "bee-product": "蜂王浆 蜂胶 花粉 蜂 黑蜂 中蜂 蜂花粉 中华蜜蜂 蜜蜂",
    "sichuan-pepper": "花椒 青花椒 藤椒 麻椒 大红袍花椒 贡椒 九叶青花椒 花椒油 藤椒油",
    "fennel-cumin": "孜然 茴香 小茴香",
    "anise-cassia": "八角 桂皮 肉桂",
    "hops": "酒花 啤酒花",
    "pepper": "胡椒 白胡椒 胡椒粉",
    "chenpi": "陈皮",
    "other-spice": "草果 香叶 芥末 山葵 丁香 山奈 辣椒粉 五香粉 豆蔻 木姜子 辣椒面 调料 十三香 鸡精 味精 辣根 沙姜 咖喱 香荚兰 香草兰",
    "salt": "盐 海盐 井盐 湖盐 竹盐 食盐 岩盐 桃花盐",
    "vinegar": "醋 陈醋 香醋 米醋 老醋 晒醋 熏醋",
    "bean-paste": "酱 豆瓣 豆瓣酱 辣酱 辣椒酱 面酱 甜面酱 豆酱 黄酱 芝麻酱 油辣椒 剁椒 剁辣椒 卤汁 糟辣椒",
    "fermented-tofu": "腐乳 豆腐乳",
    "soy-sauce": "酱油 生抽 老抽",
    "douchi": "豆豉",
    "seafood-sauce": "虾酱 虾油 蚝油 鱼露",
    "pickle": "榨菜 泡菜 酸菜 咸菜 酱菜 腌菜 冬菜 大头菜 芽菜 泡椒 酱瓜 黄瓜皮 酸笋 糖蒜 酸豆角 萝卜条 腌萝卜 乳瓜 泡姜 糖醋蒜 甜蒜 什锦菜 泡辣椒",
    "green-tea": "绿茶 毛尖 毛峰 龙井 瓜片 碧螺春 雀舌 翠芽 云雾 香尖 曲毫 松针 猴魁 剑毫 银毫 银芽 雪芽 仙芽 玉露 碧芽 毛尖茶 毛峰茶 龙井茶 云雾茶 猴魁茶 玉露茶 雀舌茶 炒青茶 紫笋茶",
    "black-tea": "红茶 祁红 滇红 宁红 宜红 川红 英红 闽红",
    "oolong": "乌龙茶 铁观音 大红袍 单丛 单枞 佛手茶 单丛茶 岩茶",
    "dark-tea": "黑茶 普洱 茯茶 砖茶 普洱茶",
    "yellow-tea": "黄茶",
    "scented-tea": "花茶",
    "herbal-tea": "苦荞茶 苦丁茶 青钱柳茶 荷叶茶 甜茶 藤茶 莓茶 老鹰茶 菊花茶 金花茶 杜仲茶 桑叶茶 银杏茶 绞股蓝茶 连翘茶 沙棘茶 枸杞茶 大麦茶 虫茶 青钱柳 俄色茶 白茶花 罗布麻茶 苦荆茶",
    "medicinal-tea": "凉茶",
    "baijiu": "酒 白酒 老窖 大曲 特曲 二锅头 老白干 白干 五粮液 郎酒 汾酒 烧酒 曲酒 青稞酒 高粱酒 头曲",
    "infused-liquor": "配制酒 药酒 五加皮酒",
    "huangjiu": "黄酒 老酒 米酒 糯米酒 花雕酒 女儿红 封缸酒 甜酒 醪糟 酒酿 红曲黄酒 红曲酒 客家娘酒 娘酒 稠酒 糟酒 加饭酒 水酒 咂酒",
    "wine": "葡萄酒 山葡萄酒 果酒 冰酒 冰葡萄酒 白兰地 青梅酒 杨梅酒 枣酒 猕猴桃酒 苹果酒 蓝莓酒 枸杞酒 桑葚酒 桑椹酒 干红葡萄酒 荔枝酒",
    "beer": "啤酒",
    "water": "矿泉水 泉水 水 饮用水 冰泉",
    "juice": "饮料 汁 果汁 椰汁 沙棘汁 豆浆 酸梅汤",
    "coffee": "咖啡 咖啡豆",
    "schisandra": "五味子",
    "forsythia": "连翘 翘",
    "gardenia": "栀子",
    "cornus": "山茱萸",
    "trichosanthes": "瓜蒌 栝楼 天花粉 栝蒌",
    "zhiqiao": "壳 枳壳 枳实",
    "amomum": "砂仁",
    "juhong": "橘红 化橘红",
    "yizhi": "益智",
    "evodia": "吴茱萸",
    "fupenzi": "覆盆子",
    "monk-fruit": "罗汉果",
    "honey-locust": "皂荚",
    "buddhas-hand": "佛手",
    "chebula": "诃子",
    "sour-jujube-seed": "酸枣仁",
    "areca": "槟榔",
    "cistanche": "蓉 肉苁蓉 苁蓉",
    "mugwort": "艾 艾草 艾叶 蕲艾 艾蒿",
    "cynomorium": "阳 锁阳",
    "selfheal": "夏枯草",
    "stevia": "甜叶菊",
    "jewel-orchid": "金线莲",
    "touhualiao": "头花蓼",
    "jiaogulan": "绞股蓝",
    "dandelion": "蒲公英",
    "mesona": "仙草 凉粉草",
    "sarcandra": "草珊瑚",
    "xihuangcao": "溪黄草",
    "rabdosia": "冬凌草",
    "andrographis": "穿心莲",
    "sweet-wormwood": "青蒿",
    "blumea": "艾纳香",
    "perilla": "苏 紫苏",
    "clinopodium": "断血流",
    "hedyotis": "白花蛇舌草",
    "plume-poppy": "博落回",
    "penthorum": "肝苏 赶黄草",
    "mulberry-leaf": "桑叶",
    "erigeron": "灯盏花",
    "mint": "薄荷",
    "epimedium": "藿 淫羊藿",
    "apocynum": "罗布麻",
    "eucommia": "仲 杜仲",
    "magnolia-bark": "朴 厚朴",
    "acanthopanax": "刺五加",
    "phellodendron": "黄柏",
    "uncaria": "钩藤",
    "dictamnus": "白鲜皮",
    "borneol": "龙脑",
    "chinese-gall": "五倍子",
    "gastrodia": "天麻",
    "dendrobium": "斛 石斛 铁皮石斛",
    "astragalus": "芪 黄芪",
    "codonopsis": "党参",
    "ginseng": "人参 西洋参 林下参",
    "pinellia": "夏 半夏",
    "danshen": "丹参",
    "huangjing": "精 黄精",
    "yuzhu": "玉竹",
    "rhubarb": "大黄",
    "fritillary": "贝母 川贝 浙贝 平贝 伊贝",
    "coptis": "连 黄连",
    "bupleurum": "柴胡",
    "danggui": "归 当归",
    "platycodon": "梗 桔梗",
    "duhuo": "独活",
    "mingshen": "川明参",
    "niuxi": "牛膝",
    "morinda": "巴戟 巴戟天",
    "aconite": "附子",
    "ophiopogon": "麦冬 麦门冬",
    "qinjiao": "艽 秦艽",
    "peony-root": "芍 白芍 赤芍 芍药",
    "peony-bark": "丹皮 牡丹皮",
    "heshouwu": "何首乌",
    "bletilla": "及 白及",
    "scutellaria": "芩 黄芩",
    "licorice": "甘草",
    "paris": "楼 重楼",
    "angelica-dahurica": "芷 白芷",
    "baizhu": "白术",
    "cangzhu": "苍术",
    "figwort": "玄参",
    "gentian": "龙胆",
    "niudali": "牛大力",
    "polygala": "远志",
    "sanyeqing": "三叶青",
    "asarum": "细辛",
    "yujin": "郁金",
    "peucedanum": "前胡",
    "glehnia": "北沙参",
    "taizishen": "太子参",
    "yinchaihu": "银柴胡",
    "aster-root": "紫菀",
    "belamcanda": "射干",
    "knotweed": "虎杖",
    "shield-yam": "盾叶薯蓣",
    "sophora-root": "苦参",
    "lindera": "乌药",
    "yanhusuo": "元胡 延胡 延胡索",
    "xiatianwu": "夏天无",
    "dipsacus": "续断",
    "saposhnikovia": "防风",
    "alisma": "泽泻",
    "acorus": "菖蒲 石菖蒲",
    "baishouwu": "白首乌",
    "chuanxiong": "芎 川芎",
    "notoginseng": "三七",
    "rehmannia": "地黄 生地黄 熟地黄",
    "typhonium": "白附子",
    "arisaema": "天南星",
    "rhodiola": "红景天",
    "ornithogalum": "虎眼万年青",
    "goji": "枸杞 杞 枸杞子 红枸杞 黑枸杞 黑果枸杞",
    "chrysanthemum": "菊 菊花 贡菊 杭白菊 雪菊",
    "honeysuckle": "金银花 银花",
    "rose": "瑰 玫瑰 玫瑰花",
    "other-flower": "桂花 红花 藏红花 茉莉花 茉莉 槐花 栀子花 霸王花 剑花 木槿花 洛神花 玉兰花 辛夷 款冬花",
    "lingzhi": "芝 灵芝 孢子粉 灵芝孢子粉",
    "poria": "苓 茯苓",
    "zhuling": "猪苓",
    "cordyceps": "虫草 冬虫夏草 蛹虫草 北虫草",
    "animal-medicine": "茸 鹿茸 阿胶 胶 鹿胶 蝎 全蝎 蜈蚣 水蛭 林蛙油 蛤蟆油 麝香 马鹿茸 梅花鹿茸 燕窝 牛黄 地龙 蚂蚁 土鳖虫",
    "noodles": "面 挂面 线 线面 面线 拉面 空心面 刀削面 手工面 索面 面条 方便面 饸饹 空心挂面 手工挂面 龙须面 伊面",
    "rice-noodles": "米粉 米线 米粉丝 粉干 濑粉 河粉 粿条 米干 饵丝 米皮 螺蛳粉",
    "glass-noodles": "粉 粉丝 粉条 粉皮 凉皮 面皮 红薯粉 红薯粉条 红薯粉丝 绿豆粉丝 土豆粉 宽粉 苕粉",
    "root-starch": "葛粉 藕粉",
    "bread": "饼 烧饼 煎饼 馍 馒头 锅盔 馕 大饼 火烧 烤饼 光饼 石子馍 面包 花馍 油饼 石头饼",
    "dumpling": "包子 饺子 粽子 粽 汤圆 元宵 馄饨 烧麦 云吞 水饺 小笼包 抄手 青团 灌汤包",
    "rice-cake": "糕 糍粑 粑 米糕 年糕 云片糕 发糕 桃片 饵块 麻糍 粿 米粑 糕团",
    "pastry": "糕点 酥饼 酥 桃酥 麻饼 桂花糕 薄饼 太谷饼 绿豆糕 糕饼 老婆饼 杏仁饼 肉脯饼 沙琪玛 松饼 鸡蛋糕 蛋糕",
    "mooncake": "月饼",
    "western-pastry": "蛋挞 葡挞 西点",
    "tofu": "豆腐 豆干 香干 腐竹 豆皮 千张 百叶 豆花 豆腐干 豆腐皮 豆腐花 臭豆腐 豆制品 豆筋 豆棍 毛豆腐 冻豆腐 豆油皮 油皮 酱干 茶干",
    "preserved-fruit": "蜜饯 果脯 脯 凉果 葡萄干 柿饼 蜜枣 熏枣 乌枣 南枣 话梅 杏脯 杏干 桃干 芒果干 地瓜干 薯干 红薯干 番薯干 苹果脯 果干 楂糕 山楂糕 果丹皮 荔枝干 龙眼干 桂圆肉 李干 刺梨干 柿干 香蕉干 冬瓜条 冬瓜糖",
    "dried-vegetable": "梅干菜 霉干菜 梅菜 干 笋干 萝卜干 菜干 玉兰片 豆角干 干菜 霉菜 脱水蔬菜 闽笋",
    "snack": "麻花 馓子 锅巴 汤 羹 罐头 小吃 粥 凉粉 胡辣汤 龟苓膏 烧仙草 膏 油条 麻叶 爆米花 炒米 薯片 糊 辣条 米花 黑芝麻糊 皮冻 油茶面 茶汤 糯米饭",
    NOT_FOOD: """花炮 烟花 礼花 砚 绣 雕 瓷 瓷器 陶 陶器 紫砂 器 漆 宣纸 纸 景泰蓝 毯 薰衣草 牧草 席草 龙须草 灯心草 蒲草 草坪 茧 蚕 丝 丝绸 绸 缎 锦 棉 棉花 苎麻 亚麻 黄麻 烟 烟叶 兰 兰花 荷花 牡丹 丹 牡丹花 月季 水仙
        杜鹃 梅花 樱花 茶花 盆景 花卉 苗木 苗 竹 木 楠 杉 石 玉 墨 笔 扇 伞 刀 剑 席 布 毛 绒 珍珠 南珠 马 桐油 沉香 檀香 松香 壶 灯 画""",
}


def _numbered(families, former, moved, size, top, what):
    """Every member's number, and every former number, to the member it opens; stops on a number
    that is used twice, ends in 00, is above `top` (the most its address's digits can write) or lies
    outside its family's block of `size`. A family starts at its block's first number; a member that
    moved to another family keeps its number, and `moved` names the family whose block it is in."""
    blocks = {}
    for family, members in families.items():
        first = next(iter(members.values()))
        if (first - 1) % size:
            raise ValueError("%s family %s starts at %d, not at the first number of a block of %d" % (what, family, first, size))
        if (first - 1) // size in blocks.values():
            raise ValueError("%s family %s starts in another family's block" % (what, family))
        blocks[family] = (first - 1) // size
    found = {}
    for family, members in families.items():
        for member, number in members.items():
            if number in found:
                raise ValueError("%s %s and %s have the same number %d" % (what, found[number], member, number))
            if not 0 < number <= top or number % 100 == 0:
                raise ValueError("%s %s: %d is not a number from 1 to %d that does not end in 00" % (what, member, number, top))
            home = moved.get(member, family)
            if home not in blocks or (number - 1) // size != blocks[home]:
                raise ValueError("%s %s: %d is not in the block of %s; a member that moved is named in the table of moves" % (what, member, number, home))
            found[number] = member
    for member, home in moved.items():
        if member not in found.values() or home == next(f for f, m in families.items() if member in m):
            raise ValueError("%s %s is listed as moved from %s, which it is in, or is not a member" % (what, member, home))
    for number, member in former.items():
        if number in found:
            raise ValueError("former number %d is %s's number now" % (number, found[number]))
        if member not in found.values():
            raise ValueError("former number %d goes to %s, which is not a %s" % (number, member, what))
        found[number] = member
    return found


# The regional cuisines, in the order the page lists them, each with its branches.
# Names are in topic/data/text.json (cuisine.sichuan, cuisine.shanghe); the areas, the characteristics and
# the sources are in topic/data/cuisines.json. Each cuisine and each branch has a page of its own, named by
# its word (collection=cuisine:sichuan, collection=cuisine:shanghe), so no two may have the same. It is
# one word: in pinyin, but in English for the cuisines of one or more peoples (CUISINE_ETHNIC) that one
# English word can name (collection=cuisine:tibetan, collection=cuisine:halal).
# A cuisine may have branches for all of its area, for some of it (the rest is in none), or none.
CUISINES = {
    "shandong": ("jinan", "jiaodong", "kongfu"),
    "sichuan": ("shanghe", "xiahe", "xiaohe"),
    "guangdong": ("guangfu", "chaozhou", "kejia"),
    "huaiyang": (),
    "fujian": ("fuzhou", "minnan", "minxi"),
    "zhejiang": ("hangzhou", "ningbo", "shaoxing", "wenzhou"),
    "hunan": ("xiangjiang", "dongting", "xiangxi"),
    "huizhou": (),
    "anhui": ("yanjiang", "huaibei"),
    "jiangsu": ("jinling", "suxi", "xuhai"),
    "dongbei": ("longjiang", "jilin", "korean"),
    "beijing": (),
    "hebei": ("jizhongnan", "saiwai", "jingdong"),
    "shanxi": ("jinzhong", "jinnan", "jindongnan", "jinbei"),
    "liaoning": (),
    "shanghai": (),
    "henan": ("yudong", "yuxi", "yunan", "yubei"),
    "hubei": ("hanmian", "jingnan", "xiangyun", "edongnan"),
    "yunnan": ("diandongbei", "diannan", "dianxibei", "dianxinan", "yi"),
    "guizhou": ("guiyang", "qianbei", "qiannan"),
    "guangxi": ("guibei", "guidongnan", "guibinhai", "zhuang"),
    "hainan": ("li",),
    "jiangxi": (),
    "shaanxi": ("guanzhong", "shanbei", "shannan"),
    "tianjin": (),
    "neimenggu": ("mongolian",),
    "xibei": ("halal",),
    "xinjiang": ("uyghur", "kazakh"),
    "tibetan": (),
    "taiwan": (),
    "macanese": (),
}
# The eight great cuisines, with 淮扬菜 where most lists have 苏菜. The others come after them on the overview of them all, in a
# group of their own, and are left out of its counts.
# The four great cuisines, an older grouping the eight build on, listed first among them.
CUISINE_FOUR = ("shandong", "sichuan", "guangdong", "huaiyang")
CUISINE_EIGHT = ("shandong", "sichuan", "guangdong", "huaiyang", "fujian", "zhejiang", "hunan", "huizhou")
# Those of one or more peoples rather than of a province, in a section of their own on that overview,
# after the others: a cuisine is listed there alone, a branch there and in the row of its cuisine, as the
# last of its branches. The build puts the section in the order of the provinces, as it does the others.
CUISINE_ETHNIC = ("mongolian", "korean", "xiangxi", "zhuang", "li", "qiannan", "dianxibei", "dianxinan", "yi", "tibetan", "halal", "uyghur", "kazakh", "macanese")
# A cuisine beyond the eight, with the one of them that is also a branch of it, its first: 安徽菜,
# the cooking of all of Anhui, holds 徽菜, that of old Huizhou; 苏菜, that of all of Jiangsu, holds
# 淮扬菜, that of Yangzhou, Huai'an and Zhenjiang; 东北菜, that of the three north-eastern provinces, holds 辽菜,
# that of Liaoning, which is not one of the eight.
CUISINE_AROUND = {"anhui": "huizhou", "jiangsu": "huaiyang", "dongbei": "liaoning"}
CUISINE_OF = {branch: cuisine for cuisine, branches in CUISINES.items() for branch in branches}
# The regional lists of the China Cuisine Association, one for each province, whose dishes are of
# the province's cuisine unless topic/data/overrides/kinds.json says otherwise.
ASSOCIATION = "dish:cca2018-"
CUISINE_OF_LIST = {
    "cn:370000": "shandong", "cn:510000": "sichuan", "cn:500000": "xiahe", "cn:440000": "guangdong", "cn:810000": "guangdong", "cn:820000": "guangdong", "cn:460000": "hainan",
    "cn:320000": "jiangsu", "cn:350000": "fujian", "cn:330000": "zhejiang", "cn:430000": "hunan", "cn:340000": "anhui",
    "cn:110000": "beijing", "cn:130000": "hebei", "cn:210000": "liaoning", "cn:310000": "shanghai", "cn:410000": "henan",
    "cn:420000": "hubei", "cn:530000": "yunnan", "cn:220000": "jilin", "cn:230000": "longjiang",
    "cn:520000": "guizhou", "cn:450000": "guangxi", "cn:360000": "jiangxi",
    "cn:140000": "shanxi", "cn:610000": "shaanxi",
    "cn:120000": "tianjin", "cn:150000": "neimenggu", "cn:620000": "xibei", "cn:640000": "xibei",
    "cn:630000": "xibei", "cn:650000": "xinjiang", "cn:540000": "tibetan", "cn:710000": "taiwan",
}

KIND_OF_NUMBER = _numbered(FAMILIES, FORMER, MOVED, 500, 9999, "kind")
FARMING_OF_NUMBER = _numbered(FARMING_FAMILIES, FARMING_FORMER, FARMING_MOVED, 100, 999, "way")
_words = list(CUISINES) + [branch for branches in CUISINES.values() for branch in branches]
if len(set(_words)) != len(_words):
    raise ValueError("two cuisines or branches have the same id: %s" % sorted({one for one in _words if _words.count(one) > 1}))

# A family of kinds, or a sector of ways of farming, holds two or more of them, so that it says
# something beside its one kind or way; a kind or a way may have a single entry. A cuisine may have a
# single branch, as what is outside that is the cuisine's too.
for _families, _what in ((FAMILIES, "family of kinds"), (FARMING_FAMILIES, "sector of ways of farming")):
    for _family, _members in _families.items():
        if len(_members) < 2:
            raise ValueError("%s %s has %d: a family needs two or more" % (_what, _family, len(_members)))


def _table():
    table = {}
    for kind, text in ENDINGS.items():
        for ending in text.split():
            if ending in table and table[ending] != kind:
                raise ValueError("ending %s is listed under both %s and %s" % (ending, table[ending], kind))
            table[ending] = kind
    return table


TABLE = _table()
LONGEST = max(len(ending) for ending in TABLE)
OVERRIDES_PATH = os.path.join(TOPIC_DATA, "overrides", "kinds.json")


def by_rule(title):
    """The kind named by the longest listed ending of the title, or None."""
    for text in (re.sub(r"[（(].*?[）)]", "", title), "".join(re.findall(r"[（(](.*?)[）)]", title))):
        for length in range(min(LONGEST, len(text)), 0, -1):
            kind = TABLE.get(text[-length:])
            if kind:
                return kind
    return None


def load_overrides():
    return read_json(OVERRIDES_PATH)


def of_title(title, overrides=None):
    """What sorts a product or an Agri-GI: {"kinds": [...]}, which is ["not-food"] for one that is
    not food, or {} for a name nothing places, which the build stops on."""
    titles = (load_overrides() if overrides is None else overrides)["titles"]
    found = titles.get(title) or by_rule(title)
    if not found:
        return {}
    return {"kinds": found if isinstance(found, list) else [found]}


def is_food(record):
    """Whether a record is of food. One with "not-food" beside a kind counts, so that check() names it."""
    return record.get("kinds") != [NOT_FOOD]


def of_entry(rid, overrides=None):
    """What sorts a heritage entry or a farm system, by id: {"kinds": [...], "farmingWays": [...]}, or
    {} for an id that is not listed, which the build stops on."""
    entry = (load_overrides() if overrides is None else overrides)["entries"].get(rid)
    return {key: entry[key] for key in ("kinds", "farmingWays") if key in entry} if entry else {}


def cuisines_of(record, overrides=None):
    """The cuisines or branches of an entry: those set for its id, or for a dish on the list of one
    of the association's provinces (CUISINE_OF_LIST), the province's; [] for an entry of none."""
    entry = (load_overrides() if overrides is None else overrides)["cuisines"].get(record["id"])
    if entry:
        return entry["cuisines"]
    if record["id"].startswith(ASSOCIATION) and record["region"] in CUISINE_OF_LIST:
        return [CUISINE_OF_LIST[record["region"]]]
    return []


def check_cuisines(record, label):
    """What is wrong with an entry's cuisines, as a list of messages."""
    found = record.get("cuisines")
    if found is None:
        return []
    where = "%s %s (%s)" % (label, record.get("id"), record.get("title"))
    if not isinstance(found, list) or not found or len(set(found)) != len(found):
        return ["%s: cuisines must be a list of different cuisines or branches, not empty" % where]
    problems = ["%s: %r is not a cuisine or a branch in topic/scripts/kinds.py" % (where, one) for one in found if one not in CUISINES and one not in CUISINE_OF]
    problems += ["%s: has both %s and its cuisine" % (where, one) for one in found if CUISINE_OF.get(one) in found or any(one == inner and around in found for around, inner in CUISINE_AROUND.items())]
    return problems


def check(record, label):
    """What is wrong with how a record is sorted, as a list of messages."""
    kinds, farming = record.get("kinds"), record.get("farmingWays")
    where = "%s %s (%s)" % (label, record.get("id"), record.get("title"))
    problems = ["%s: %r is not one of the kinds in topic/scripts/kinds.py" % (where, kind) for kind in kinds or [] if kind not in FAMILY_OF]
    if farming is not None and (not isinstance(farming, list) or not farming or len(set(farming)) != len(farming)):
        problems.append("%s: farmingWays must be a list of different ways, not empty" % where)
    problems += ["%s: %r is not one of the ways of farming in topic/scripts/kinds.py" % (where, one) for one in farming or [] if one not in FARMING]
    if "farming" in record:
        problems.append("%s: the way of farming goes in farmingWays, a list" % where)
    if kinds is None:
        problems.append("%s: has no kinds: set them in topic/data/overrides/kinds.json and run topic/scripts/kinds.py --write" % where)
    elif not kinds and not farming:
        problems.append("%s: has neither a kind nor a way of farming" % where)
    if label == "farm" and not farming:
        problems.append("%s: a farm system needs a way of farming" % where)
    return problems


def _files():
    """Every file of sorted records, with whether its records are sorted by title."""
    for path in sorted(glob.glob(os.path.join(TOPIC_DATA, "products", "*.json"))) + [os.path.join(TOPIC_DATA, "agi_entries.json")]:
        yield path, True
    for path in sorted(glob.glob(os.path.join(TOPIC_DATA, "heritage*.json"))) + [os.path.join(TOPIC_DATA, "farm_heritage.json")]:
        yield path, False
    yield os.path.join(TOPIC_DATA, "dishes.json"), None  # dishes have cuisines only


def main(write):
    overrides = load_overrides()
    by_kind, titles, ids, unplaced = {}, set(), {}, set()
    by_cuisine, everyone = {}, {}  # each cuisine's and branch's records; every record's title by id
    for path, by_title in _files():
        records = read_json(path)
        done = []
        for record in records:
            found = {} if by_title is None else of_title(record["title"], overrides) if by_title else of_entry(record["id"], overrides)
            everyone[record["id"]] = record["title"]
            if by_title:
                titles.add(record["title"])
            elif by_title is not None:
                ids[record["id"]] = record["title"]
            if not found and by_title is not None:
                unplaced.add(record["title"])
            cuisines = cuisines_of(record, overrides)
            if cuisines:
                found = dict(found, cuisines=cuisines)
            for one in cuisines:
                by_cuisine[one] = by_cuisine.get(one, 0) + 1
            for kind in found.get("kinds", []):
                by_kind.setdefault(kind, set()).add(record["title"])
            # The sorting goes right after the title, where it was before if it was there.
            rest = [(key, value) for key, value in record.items() if key not in ("kinds", "farming", "farmingWays", "cuisines")]
            at = next(n for n, (key, _v) in enumerate(rest) if key == "title") + 1
            if len(rest) > at and rest[at][0] in ("own", "hant"):
                at += 1
            done.append(dict(rest[:at] + list(found.items()) + rest[at:]))
        if write:
            write_json(path, done)
    for family, kinds in FAMILIES.items():
        print(family + ": " + ", ".join("%s %d" % (kind, len(by_kind.get(kind, ()))) for kind in kinds))
    print("not food: %d" % len(by_kind.get(NOT_FOOD, ())))
    print("no rule places (%d): %s" % (len(unplaced), " ".join(sorted(unplaced))))
    stale = [title for title in overrides["titles"] if title not in titles]
    stale += [rid for rid, entry in overrides["entries"].items() if ids.get(rid) != entry["title"]]
    stale += [rid for rid, entry in overrides["cuisines"].items() if everyone.get(rid) != entry["title"]]
    for cuisine, branches in CUISINES.items():
        print("cuisine %s: %d; %s" % (cuisine, by_cuisine.get(cuisine, 0), ", ".join("%s %d" % (one, by_cuisine.get(one, 0)) for one in branches)))
    print("corrections for a name or id no record has (%d): %s" % (len(stale), " ".join(stale)))


if __name__ == "__main__":
    import sys

    main("--write" in sys.argv[1:])
