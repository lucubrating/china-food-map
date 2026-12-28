#!/usr/bin/env python3
"""Import the agricultural product geographical indications (AGIs) registered by the agriculture
ministry from 2008 to 2022, many of which CNIPA later recognised as geographical indication products.

Sources (research/downloads/):
  agi/agi.json         the ministry's register as published by the China Green Food Development
                       Center (greenfood.agri.cn): number, name, province, year, holder
  anluyun/anluyun.jsonl  the national AGI query system (anluyun.com): place and area text
  moa-agi/*.htm        the ministry's announcement pages, for rows the two above get wrong or lack

Output: data/agi.json, one entry per AGI:
  no, name, province, year, holder   from greenfood (FIX corrects its slips)
  place, area                        from anluyun, or from an announcement where anluyun has none
  product                            the title of the product on the map it is, if any
  area_from                          where the area was read: anluyun, or an announcement's address
  refs                               the announcement that registered it, and the sources beyond
                                     greenfood's for the facts a page shows

An AGI is the product on the map with the same name in the same province, or with a name that
contains the other's (盐池滩羊肉 for 盐池滩羊). NOT_THE_SAME lists matches by containment that are
different products, and THE_SAME products whose name the two registers write another way.

Usage:
  python3 -I scripts/import_agi.py
"""
import collections
import glob
import html
import json
import os
import re
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
sys.path.insert(0, os.path.join(ROOT, "scripts"))
from common import mend_marks, province_code  # noqa: E402

DOWNLOADS = os.path.join(ROOT, "research", "downloads")
# greenfood names a few cities with their own plans in place of the province.
CITY = {"青岛": "山东", "大连": "辽宁", "宁波": "浙江", "厦门": "福建", "深圳": "广东"}
# greenfood's slips, with where the correct form is found.
FIX = {
    "AGI00732": {"holder": ("蒲江县农村发展局鹤山片区农业技术服务站", "agi-anluyun")},
    "AGI00759": {"holder": ("阜城县农林局蔬菜办公室", "agi-anluyun")},
    "AGI00287": {"holder": ("宜兴市茶业协会", "moa-agi-1374")},
    "AGI00307": {"name": ("乐都紫皮大蒜", "moa-agi-1374")},
}
# Announcement pages, saved under their address with "/" as "_": the work a fact shown on a page
# cites, or the address recorded where only the area is read from one.
PAGES = {
    "t20100606_6295913": "moa-agi-1374",
    "t20100606_1538766": "moa-agi-1208",
    "t20140526_6296036": "moa-agi-2105",
    "t20140807_6296044": "moa-agi-2136",
}


# The ministry's announcements registering AGIs, as (last number, announcement): an AGI is
# registered by the first announcement whose last number is not below its own. Each announcement's
# numbers run unbroken; they were read from its table, or, where the table is a scan or an e-book
# file, set by the count and first product its page names, or by its number alone where its page is
# no longer online. AGI00465 was never issued.
NOTICES = [
    (28, 1054), (62, 1080), (95, 1107), (121, 1119), (133, 1189), (153, 1208), (171, 1236),
    (185, 1267), (202, 1297), (211, 1351), (264, 1364), (286, 1366), (307, 1374), (328, 1395),
    (362, 1459), (408, 1478), (439, 1509), (536, 1517), (586, 1635), (644, 1645), (709, 1675),
    (749, 1690), (836, 1699), (868, 1763), (1002, 1813), (1048, 1870), (1195, 1925), (1249, 1989),
    (1376, 2046), (1455, 2105), (1496, 2136), (1589, 2179), (1662, 2231), (1734, 2277),
    (1793, 2314), (1896, 2384), (1934, 2435), (2005, 2468), (2062, 2486), (2118, 2520),
    (2160, 2578), (2243, 2620), (2378, 2651), (2451, 40), (2521, 62), (2524, 71), (2595, 126),
    (2639, 185), (2779, 213), (3091, 290), (3269, 378), (3455, 431), (3511, 532),
]


# anluyun's area text often goes on to describe the place: where it lies, its neighbours, size,
# height, climate, history, output. trim_area() keeps only what states the range: the places it
# covers, its bounds and its coordinates. Clauses are kept or dropped whole, and nothing is
# reworded. AREA gives, for areas the rule does not cut cleanly, the parts of the text to keep, each
# as it is written there; None where the text does not state the range at all (it describes the
# county). Only the areas of products protected by both offices have been read one by one; the
# others are trimmed by the rule alone.
DESCRIBES = re.compile(r"产量|年产|产值|销售额|存栏|出栏|饲养量|面积|规模|海拔|坡度|东西|南北|横距|纵距|接壤|毗邻|"
                       r"相邻|相连|为邻|连接|交界|隔江|隔河|相望|相接|连界|比邻|位于|地处|介于|地势|地形|人口|"
                       r"历史|之称|气候|无山|区位|丘陵|山地|适合|最好|万亩|公顷|拉丁|河谷区|发育|作伴|优质|名优|著名|闻名|航班|蕴藏|"
                       r"覆盖率|已建成|有机|品质|沿用|汛期|主导|大镇|交易量|平方千米|全部达到|连成一片|土壤|"
                       r"加工技术|传统的|为主的|之一|之乡|咽喉|通航|重镇|农产区|美誉|标志性|北大门|唯一的|边境农场|干旱地区|"
                       r"多亩|下的一个镇|生产主产区|推广种植的|食用品种|最适宜种植|公里|交通|远销|民航|4A级|草场|推广品种|水泥路|"
                       r"火车站|矿务局|中心镇|以下简称|类型的经济区|自然保护区|提供了|在全国|邻|西接|南连|北连|东连|东靠|北依|"
                       r"搭界|为界|接攘|相依|毗连|天蓝|横贯|腹地|[东南西北]临|[东南西北]抵|[东南西北]界")
SIZE = re.compile(r"面积|产量|规模|万亩|公顷|\d亩|余亩|\d+吨|万只|余吨")
STATES = re.compile(r"范围(为|包括|是|：|:)|保护范围|保护区域|产地位于|产于")
PLACES = re.compile(r"[乡镇村旗区县市场州]|苏木|嘎查|街道|东经|北纬|至|到")
AREA = {
    "AGI00037": ["小梁山西瓜产于新民市梁山镇、卢屯乡、姚堡乡等3个乡镇。"],
    "AGI00054": ["种植行政区属于陕西省横山县的党岔、武镇、高镇、石窑沟、韩岔、殿市、南塔、响水、波罗、白界、雷龙湾、横山镇、赵石畔、塔湾、艾好峁、双城、石湾、魏家楼等18个乡镇的358行政村和石马坬农场的10个分场。"],
    "AGI00102": ["行政区域包括永吉县岔路河特色农业经济开发区现辖的万昌镇、岔路河镇、一拉溪镇、金家乡、星星哨水库灌区管理局，共计3镇1乡1个管理局55个行政村的水稻田。",
                 "地理位置为:东经125°33′-126°12′，北纬43°23′-43°52′，",
                 "具体地域范围是：东至一拉溪镇贾河子村代王沟屯东与吉林市交界处，南至金家乡金家村碾子沟屯南黄榆背山西坡，西到万昌镇新房子村后杨家屯饮马河东岸，北到一拉溪镇富家村朱下沟屯北与九台市交界处。"],
    "AGI00152": ["庆阳苹果产区主要集中在中南部的96个乡镇。包括西峰区的7个乡镇、庆城县的15个乡镇，环县的7个乡镇、华池县的8个乡镇、合水县的12个乡镇、正宁县的10个乡镇、宁县的18个乡镇、镇原县的19个乡镇。"],
    "AGI00157": ["邻水脐橙产于邻水县柑子镇、观音桥镇、冷家乡、城北镇、城南镇、牟家镇、合流镇、四海乡、坛同镇、子中乡、九龙镇、御临镇、黎家乡、袁市镇、关河乡、两河乡、丰禾镇、长滩乡、凉山乡、复盛乡、八耳镇、石永镇、荆坪乡、柳塘乡、石滓乡、兴仁乡、王家镇、三古乡、护邻乡、同石乡等30个乡镇。"],
    "AGI00168": None,
    "AGI00232": ["其分布区包括双塔区的孙家湾、长宝营子、桃花吐；龙城区的大平房、西大营子；朝阳县的杨树湾、波罗赤、东大道、二十家子、根德、羊山；凌源市的乌兰白、四官营子；北票市的上园、三宝营；喀左县的水泉、六官营子；及建平县南部山区的万寿、富山等部分乡镇，"],
    "AGI00318": ["苍溪川明参产于四川省广元市苍溪县辖区域内的龙山镇、双河乡、河地乡、运山镇、文昌镇、岳东镇、白山乡、彭店乡、石马镇、东溪镇、高坡镇、黄猫乡、龙洞乡、石灶乡、月山乡、歧坪镇、白驿镇、漓江镇、土鲤乡、元坝镇、石门乡、唤马镇、中土乡、龙王镇、三川镇、新观乡、雍河乡、五龙镇、永宁镇、鸳溪镇、白鹤乡、浙水乡、陵江镇、东青镇、八庙镇、禅林乡、白桥镇、亭子乡、云峰镇等39个乡镇。"],
    "AGI00308": ["产品涉及全市7个县（市）区132个乡镇，地理坐标为东经118°50′—121°20′，北纬40°35′—42°20′，"],
    "AGI00376": ["划定哈拉海乡、七棵树镇、鲁河乡、龙兴镇、济沁河乡、山泉镇、龙江镇、杏山乡、景星镇为龙江小米农产品地理标志区域保护范围，"],
    "AGI00443": ["地理坐标为东经117°57′00″～118°30′00″，北纬30°38′00″～31°10′00″。", "下辖8个镇：籍山、弋江、许镇、家发、工山、何湾、烟墩、三里。"],
    "AGI00498": ["文登大樱桃地理标志申请登记保护地域范围为界石、葛家、大水泊、文登营、米山、宋村6个镇、龙山、环山、天福3个办事处和开发区的420个行政村，东至大水泊镇孤石村，西至葛家镇西谭家口村，南至宋村西海庄村，北至界石镇店子村，地理坐标为东经121°43′00″～122°19′00″，北纬37°08′00″～37°16′00″。"],
    "AGI00518": ["地理坐标为东经108°49′25″-109°36′20″，北纬33°25′31″-33°55′28″。", "其分布区域包括全县16个乡镇。"],
    "AGI00523": ["西昌洋葱农产品地理标志保护范围为西昌市安宁镇、太和镇、礼州镇、马道镇、黄联关镇、佑君镇、川兴镇、月华乡、琅环乡、兴胜乡、樟木箐乡、西乡乡、小庙乡、裕隆乡、高草乡、西溪乡、中坝乡、阿七乡、黄水乡、经久乡、西郊乡、高枧乡、海南乡、大兴乡共计24个乡镇162个村。"],
    "AGI00774": ["海门山羊原产地位于江苏省海门市，包括三星镇、天补镇，三和镇、德胜镇、海门镇、开发区、三厂镇、常乐镇、麒麟镇、悦来镇、三阳镇、临江镇、海永乡、万年镇、树勋镇、四甲镇、货隆镇、王浩镇、余东镇、正余镇、包场镇、刘浩镇、东灶港镇、天补农科所、市水产养殖场、长江芦荡养殖场、市苗圃。区域范围：北纬31°46′-32°09′，东经121°04′-121°32′，"],
    "AGI00823": ["地处东经109°44′10″-110°40′60″，北纬33°25′00″-34°25′58″，", "核桃种植涉及全县25个乡镇，381个村民委员会，3027个村民小组。"],
    "AGI00937": ["洪江雪峰乌骨鸡原产于湖南省怀化市洪江区辖区内的桂花园乡、横岩乡、常青乡的三乡22个自然村，"],
    "AGI00972": ["呈贡宝珠梨产于云南省呈贡县境内吴家营、马金铺两街道丘陵地带，包括吴家营街道的万溪冲、前卫营、段家营、郎家营、缪家营以及马金铺街道的横冲、庄子、秋木箐、小营、大营10个村社。呈贡宝珠梨产地地理坐标为：东经102°48′-102°53′，北纬24°45′-24°52′，"],
    "AGI00985": ["地理位置处于东经107°56′20″～108°38′08″、北纬35°14′40″～35°36′18″之间。", "正宁大葱划定的地域保护范围是正宁县内包括宫河镇、周家乡、榆林子镇、永正乡、山河镇、西坡乡、永和镇、湫头乡、五顷塬乡、三嘉乡10个乡镇所辖58个行政村，"],
    "AGI00878": ["北镇葡萄保护范围位于东经121°33′—121°55′，北纬41°22′—41°46′之间，覆盖境内大市、正安、富屯、广宁、鲍家、常兴店、闾阳、沟帮子、廖屯、赵屯等10个乡镇，"],
    "AGI01052": ["迁西栗蘑农产品地理标志地域保护范围为：迁西县汉儿庄乡、滦阳乡、洒河桥镇、三屯营镇、白庙子乡、渔户寨乡、上营乡、金厂峪镇、太平寨乡、东荒峪乡、旧城乡、罗家屯镇、兴城镇、尹庄乡、新集乡、新庄乡、东莲花院乡共17个乡、镇，辖400个行政村。", "以迁西县县域边界为准。"],
    "AGI01096": ["申报地理标志产品保护范围为：东经117°18’48”–117°26’10”，北纬31°42’54”–31°49’11”，", "包括大圩镇15个行政村，"],
    "AGI01147": ["钟祥市钟祥葛粉产于钟祥市张集镇、客店镇两镇的罗家庄、云岭寨、天星畈、薛店、杨畈、建国、响水潭、包家畈、宗家湾、牌坊、长河、王家河、张家畈、泉水河、黑王寨、沙河、刘家畈、蔡家岭、双庙畈、万金淌、徐家湾、斋公岭、张林冲、月亮门、黄祠、卓家河、竹林岗、陈家湾、马湾、杨岭、南庄、明灯、邵集、马咀、元台、官湾、新屋湾、邵台、杨庙、朝阳店、赵泉河等41个村。",
                 "地理坐标为东经112°07′-113°00′，北纬30°42′-31°36′之间。"],
    "AGI01184": ["柴达木枸杞的地域保护范围为青海省海西州境内。", "地理坐标为：地理位置介于东经90°05′—99°45′，北纬35°02′ —39°20′之间，", "主要主产区为海西州都兰县、德令哈市、格尔木市、乌兰县。"],
    "AGI01304": ["阳信位于东经117°15′～117°52′，北纬37°26′～37°43′，", "阳信鸭梨划定的地域保护范围是山东阳信县所属各村镇。"],
    "AGI01347": ["普洱咖啡产地位于云南省普洱市境内，涉及思茅区、宁洱县、墨江县、景谷县、景东县、镇沅县、江城县、澜沧县、孟连县、西盟县1区9县，共84个乡（镇）。地理坐标位为：北纬22°02″～24°50″，东经99°09″～102°19″之间，"],
    "AGI01458": ["涉县柴胡主要分布在涉县境内。", "涉及偏城镇、偏店乡、鹿头乡、辽城乡、索堡镇、河南店镇、固新镇、西达镇、合漳乡、关防乡、更乐镇、井店镇、西戌镇、龙虎乡、木井乡、涉城镇、神头乡等17个乡镇308个村，地理坐标为东经113°26′55″～114°00′16″，北纬36°16′18″～36°54′07″。"],
    "AGI01464": ["亳菊地域保护范围为：亳州市谯城区、涡阳县沿涡河流域共15个乡镇（十八里镇、魏岗镇、古井镇、华佗镇、五马镇、谯东镇、观堂镇、沙土镇、十河镇、双沟镇、赵桥乡、十九里镇、大杨镇、城父镇、义门镇）。地域坐标为：北纬33°35′-34°04′、东经115°32′-116°06′，东到涡阳县义门镇，西到谯城区魏岗镇，南到谯城区双沟镇，北到谯城区古井镇，"],
    "AGI01494": ["腾冲红花油茶油的产地位于云南省保山市腾冲县境内，涉及界头、曲石、明光、滇滩、固东、马站、北海、芒棒、腾越、和顺、中和、猴桥、荷花、团田、蒲川、新华、五合、清水18个乡镇；地理坐标为：东经98°05′～98°46′，北纬24°38′～25°52′，"],
    "AGI01604": ["佳木斯大米地域保护范围", "包括佳木斯郊区、桦南县、桦川县、汤原县、同江市、富锦市、东风区等七个市县区。"],
    "AGI01708": ["彭州川芎", "农产品地理标志地域保护范围包括成都市彭州市敖平镇、葛仙山镇、红岩镇、军乐镇、升平镇、天彭镇等6个镇。"],
    "AGI01781": ["镇坪黄连保护区域位于陕西省安康市东南部镇坪县，", "东至城关镇友谊村，南至华坪镇榆龙村，西至上竹镇化龙村，北至曾家镇金坪村。地理坐标为东经109° 11′-109° 38′，北纬31° 42′-32° 13′。涉及华坪、钟宝、小曙河、曙坪、上竹、城关、牛头店、洪石、曾家等9个镇41个行政村，"],
    "AGI02013": ["地理坐标东经121°25ˊ至122°30ˊ，北纬40°39ˊ至41°27ˊ之间。", "涉及全市三区一县唐家镇、清水镇、大洼镇、田家镇、新兴镇、新立镇、王家镇、东风镇、西安镇、新开镇、平安镇、榆树镇、赵圈河镇、田庄台镇、荣兴镇、得胜镇、高升镇、陈家镇、坝墙子镇、古城子镇、沙岭镇、甜水镇、吴家镇、太平镇、东郭镇、羊圈子镇、石新镇共28个乡镇，317个行政村。"],
    "AGI02015": ["黑山花生，产地位于辽宁省锦州市黑山县，地理标志地域保护范围为黑山县所辖21个乡镇，分别为英城子乡、新立屯镇、薛屯乡、芳山镇、八道壕镇、白厂门镇、太和镇、无梁殿镇、镇安乡、胡家镇、半拉门镇、绕阳河镇、历家镇、姜屯镇、新兴镇、大兴乡、常兴镇、四家子镇、大虎山镇、段家乡、黑山镇。地理坐标为东经121°49′-122°36′，北纬41°28′-42°8′。"],
    "AGI02211": ["西峡香菇农产品地理标志登记地域保护，覆盖西峡境内全域除城区外16个乡镇：丹水、田关、阳城、回车、丁河、重阳、西坪、桑坪、米坪、石界河、军马河、二郎坪、五里桥、双龙、太平镇、寨根。涉及242个行政村，其保护范围地理坐标为北纬33°05′—33°48′东经111°01′—111°46′，"],
    "AGI02212": ["淮阳黄花菜农产品地理标志登记地域保护，覆盖淮阳县境内城关镇、白楼镇、安岭镇、临蔡镇、四通镇、黄集乡、葛店乡、大连乡、冯塘乡、刘振屯乡、朱集乡、鲁台镇、新站镇、王店乡、豆门乡、郑集乡、曹河乡、齐老乡共18个乡（镇），其保护范围地理坐标为东经114°38′至115°04′，北纬33°20′至34°00′，"],
    "AGI02418": ["德庆巴戟保护区德庆县境内包括德城街道办、新圩镇、官圩镇、马圩镇、悦城镇、武垄镇、播植镇、九市镇、莫村镇、高良镇、回龙镇、凤村镇、永丰镇13个乡镇。地理位置坐标为东经111°31′～112°15′，北纬23°04′～23°30′,"],
    "AGI02425": ["资中血橙农产品地理标志保护区域范围包括资中县重龙镇、水南镇、明心寺镇、银山镇、公民镇、陈家镇、宋家镇、双河镇、板栗桠镇、新桥镇、兴隆街镇、鱼溪镇、金李井镇、铁佛镇、高楼镇、归德镇、甘露镇、球溪镇、顺河场镇、走马镇、罗泉镇、龙结镇、配龙镇、发轮镇、龙江镇、孟塘镇、骝马镇、双龙镇、马鞍镇、狮子镇、太平镇、龙山镇、苏家湾镇等33个镇,391个行政村。地理坐标为：东经104°27′～105°07′,北纬29°34′～30°24′。"],
    "AGI02921": ["柘城辣椒农产品地理标志登记地域保护范围，覆盖柘城县境，", "柘城地理坐标介于东经115°06′至115°32′、北纬34°00′至34°15′之间，", "北起惠济乡，南到张桥镇，东至起台镇，西至申桥乡，", "辖20个乡镇，289个行政村。"],
    "AGI03190": ["济源冬凌草", "农产品地理标志登记地域保护，覆盖济源境内下冶、邵原、王屋、思礼、克井、承留、五龙口、大峪、坡头等9个镇，涉及韩旺村、枣庙村等330个行政村，其保护范围地理坐标为东经112°01′至112°45′，北纬34°58′至35°16′，"],
    "AGI03248": ["得荣树椒农产品地理标志的保护范围为：得荣县松麦镇、瓦卡镇、古学乡、曲雅贡乡、奔都乡、徐龙乡、贡波乡、斯闸乡、八日乡共9个乡镇、43个村。地理坐标为东经99°07′56″～99°34′23″，北纬28°09′38″～29°10′29″。"],
    "AGI03268": ["库尔勒香梨农产品地理标志地域保护范围包括英下乡、铁克其乡、恰尔巴格乡、兰干乡、上户镇、托布力其乡、和什力克乡、阿瓦提乡、哈拉玉宫乡、普惠乡、西尼尔镇共11个乡镇58个行政村。地理坐标位于：东经85°14′10″～86°34′21″、北纬41°10′48″～42°21′36″之间，"],
}


def finish(text):
    """Ends a trimmed text with a full stop in place of the comma or semicolon it was cut at."""
    text = re.sub(r"[，,；;、：:\s]+$", "", text)
    return text + "。" if text and not text.endswith("。") else text


def trim_area(no, text):
    if no in AREA:
        if AREA[no] is None:
            return ""
        for part in AREA[no]:
            if part not in text:
                raise SystemExit("AREA %s: not in the text: %s" % (no, part))
        return finish("".join(finish(part) if part.endswith(("。", "，", ",", "；")) else part for part in AREA[no]))
    paras = [p.strip() for p in text.split("\n") if p.strip()]
    # Of several paragraphs, the first that names the range (the others describe the place).
    stating = [p for p in paras if re.search(r"范围|产区|产于|产地|分布", p)]
    if len(paras) > 1 and stating:
        paras = stating[:1]
    out = []
    for para in paras:
        kept = []
        for clause in re.findall(r"[^，,；;。]+[，,；;。]?", para):
            body = clause.rstrip("，,；;。")
            if re.search(r"东经|北纬", body) and not re.search(r"面积|海拔|长|宽", body):
                kept.append(clause)
            elif SIZE.search(body) or DESCRIBES.search(body) and not STATES.search(body):
                continue
            elif PLACES.search(body):
                kept.append(clause)
        out.append(finish("".join(kept)))
    return "".join(out)


def page_source(path):
    name = os.path.basename(path)
    return PAGES.get(re.search(r"(t\d+_\d+)", name).group(1)) or "https://" + re.sub(r"(t\d+)/(\d+\.htm)$", r"\1_\2", name.replace("_", "/"))


# Matches by containment that are different products: the three AGI melons of Hami are each one
# place's, while the geographical indication 哈密瓜 covers the whole prefecture.
NOT_THE_SAME = {("AGI00338", "哈密瓜"), ("AGI01889", "哈密瓜"), ("AGI02594", "哈密瓜")}
# AGIs that are a product whose name the two registers write another way, with the product's title:
# the same area, holder or towns in both. 𥕢 is written as 石曹 by the ministry's pages, and 祁 as 祈
# by the register and the query system, whose own area text writes 祁紫菀. 广济 is 武穴's name
# before 1987. The others were protected by both offices under two names.
THE_SAME = {
    "AGI00307": "乐都紫皮大蒜",
    "AGI01336": "𥕢上萝卜",
    "AGI01054": "祁紫菀",
    "AGI00165": "广济佛手山药",
    "AGI00666": "滨海白首乌",
    "AGI00519": "长宁竹荪（长宁长裙竹荪）",
    "AGI00332": "南丰蜜桔",
    "AGI03427": "察隅龙爪稷",
}


def core(text):
    text = re.sub(r"[\s“”\"·・（）()]", "", text)
    return text.replace("○", "〇").replace("O", "〇").replace("黒", "黑")


def names(title):
    title = re.sub(r"[\s“”\"·・]", "", title)
    return {core(title), core(re.sub(r"（.*?）|\(.*?\)", "", title))} | {core(part) for part in re.findall(r"（(.*?)）", title)}


def cell(text):
    text = re.sub(r"<br\s*/?>", "", text, flags=re.I)
    return re.sub(r"\s+", "", html.unescape(re.sub(r"<[^>]+>", "", text)))


def announcement_rows():
    """{(name, province): (area, work)} from the announcement pages' tables."""
    found = {}
    for path in sorted(glob.glob(os.path.join(DOWNLOADS, "moa-agi", "*.htm"))):
        work = page_source(path)
        page = re.sub(r"<script.*?</script>|<style.*?</style>", "", open(path, encoding="utf-8", errors="replace").read(), flags=re.S | re.I)
        for row in re.findall(r"<tr[^>]*>(.*?)</tr>", page, flags=re.S | re.I):
            cells = [cell(c) for c in re.findall(r"<t[dh][^>]*>(.*?)</t[dh]>", row, flags=re.S | re.I)]
            if len(cells) < 5 or not cells[0].isdigit():
                continue
            # Columns: number, name, (kind,) province, holder, area, ...
            name = cells[1]
            rest = cells[2:] if province_code(cells[2]) else cells[3:]
            if len(rest) >= 3:
                found[(core(name), province_code(rest[0]))] = (rest[2], work)
    return found


def main():
    green = json.load(open(os.path.join(DOWNLOADS, "agi", "agi.json"), encoding="utf-8"))
    anlu, by_no = {}, collections.defaultdict(list)
    for line in open(os.path.join(DOWNLOADS, "anluyun", "anluyun.jsonl"), encoding="utf-8"):
        row = json.loads(line)
        anlu.setdefault((core(row["Name_"]), province_code(row["AreaName"] or row["head"][1])), row)
        by_no[row["CertiNo"].strip().upper()].append(row)
    pages = announcement_rows()
    # A product of an earlier notice that a later notice publishes under another name takes the
    # later name (data/overrides/same-products.json), as the build does: an AGI is matched by the
    # name either notice gives, and joined to the product by the name it takes.
    same = json.load(open(os.path.join(ROOT, "data", "overrides", "same-products.json"), encoding="utf-8"))["titles"]
    products, adopted = collections.defaultdict(list), {}
    for path in glob.glob(os.path.join(ROOT, "data", "products", "*.json")):
        for record in json.load(open(path, encoding="utf-8")):
            products[record["region"]].append(record["title"])
            if record["id"] in same:
                adopted[(record["region"], record["title"])] = same[record["id"]]

    out, counts = [], collections.Counter()
    for row in sorted(green, key=lambda r: r["certificateId"]):
        no = row["certificateId"].strip().upper()
        province = province_code(CITY.get(row["address"], row["address"]))
        # Two names carry a line break; the zero of a number is written 〇, not ○ or the letter O
        # (一七O团), and 黑 is not written in its Japanese form 黒.
        name = re.sub(r"\s+", "", row["productName"]).replace("○", "〇").replace("黒", "黑")
        name = re.sub(r"(?<=[一二三四五六七八九十〇])O|O(?=[一二三四五六七八九十〇])", "〇", name)
        entry = {"no": no, "name": name, "province": "cn:" + province, "year": int(row["date"]),
                 "holder": row["certificatePossessor"].strip()}
        number = int(no[3:])
        refs = ["moa-agi-%d" % next(notice for last, notice in NOTICES if number <= last)]
        for field, (value, work) in FIX.get(no, {}).items():
            entry[field] = value
            refs.append(work)
        # anluyun is matched by name and province, since it gives a few numbers to two products;
        # failing that by number, where it gives the number once (its 金山时雨茶 for 金山时雨).
        other = anlu.get((core(name), province)) or (by_no[no][0] if len(by_no[no]) == 1 else None)
        area = (other or {}).get("area", "")
        if area == "暂缺":
            area = ""
        if area:
            area = trim_area(no, area)
        source = "agi-anluyun" if area else ""
        if other:
            entry["place"] = (other.get("head") or ["", ""])[1] or other["AreaName"]
        if not area and (core(name), province) in pages:
            area, source = pages[(core(name), province)]
        if area:
            # The text of 门隅佛芽·玉罗冈吉 has "?" for the dot in its own name.
            entry["area"] = mend_marks(area).replace("佛芽?玉", "佛芽·玉")
            entry["area_from"] = source
        titles = products["cn:" + province]
        match = [t for t in titles if names(t) & names(name)]
        if not match:
            match = [t for t in titles if core(name) in core(t) or core(t) in core(name)]
        match = sorted({adopted.get(("cn:" + province, t), t) for t in match if (no, t) not in NOT_THE_SAME})
        if no in THE_SAME:
            if THE_SAME[no] not in titles:
                print("THE_SAME: no product %s in %s for %s" % (THE_SAME[no], province, no))
            match = [THE_SAME[no]]
        if len(match) == 1:
            entry["product"] = match[0]
        elif match:
            print("more than one product for %s %s: %s" % (no, name, "、".join(match)))
        if refs:
            entry["refs"] = sorted(set(refs))
        counts["on the map" if "product" in entry else "not on the map"] += 1
        counts["with area"] += bool(area)
        out.append(entry)
    path = os.path.join(ROOT, "data", "agi.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
        f.write("\n")
    print(len(out), "AGIs:", dict(counts))


if __name__ == "__main__":
    main()
