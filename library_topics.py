"""Object and subject facets for the reader.

Use editorial tags, category labels and titles. Names in the full abstract
may simply be background comparisons. These facets never decide eligibility.
Known synonyms augment the designation grammar, so a new object need not be
listed here.
"""

import re
import unicodedata
from functools import lru_cache

# A single study can use several designations of one body. See also
# https://doi.org/10.3847/1538-3881/aaa5a2 (active asteroids, Table 1)
# https://www.hou.usra.edu/meetings/lpsc2025/pdf/2621.pdf (dual designations)
# https://science.nasa.gov/image-article/apod-2025-july-17-3i-atlas/
# https://pages.astro.umd.edu/~farnham/comets/periodic_comets.shtml
# Names shared by surveys or several comets (ATLAS, PANSTARRS, LINEAR, etc.)
# are deliberately not standalone synonyms.
_NAMES = {
    '1I/ʻOumuamua': (
        '1I',
        'Oumuamua',
        '奥陌陌',
        '歐陌陌',
        '奧陌陌',
        'A/2017 U1',
        'C/2017 U1',
        '2017 U1',
    ),
    '2I/Borisov': ('2I', 'Borisov', '鲍里索夫', '鮑里索夫', 'ボリソフ', 'C/2019 Q4', '2019 Q4'),
    '3I/ATLAS': ('3I', '3I ATLAS', 'C/2025 N1', '2025 N1', 'A11pl3Z'),
    '1P': ('Halley', '哈雷彗星'),
    '2P': ('Encke', '恩克彗星'),
    '3D': ('Biela', '比拉彗星'),
    '7P': ('Pons-Winnecke',),
    '9P': ('Tempel 1', 'Tempel I', '坦普尔一号'),
    '10P': ('Tempel 2', 'Tempel II'),
    '12P': ('Pons-Brooks', '庞斯-布鲁克斯'),
    '13P': ('Olbers',),
    '15P': ('Finlay',),
    '17P': ('Holmes', '霍姆斯彗星'),
    '19P': ('Borrelly', '波瑞利彗星'),
    '21P': ('Giacobini-Zinner',),
    '22P': ('Kopff',),
    '29P': ('Schwassmann-Wachmann 1', 'Schwassmann-Wachmann I', 'SW1', '施瓦斯曼-瓦赫曼1号'),
    '39P': ('Oterma',),
    '41P': ('Tuttle-Giacobini-Kresák',),
    '45P': ('Honda-Mrkos-Pajdušáková',),
    '46P': ('Wirtanen', '维尔塔宁', '维尔塔南'),
    '55P': ('Tempel-Tuttle',),
    '63P': ('Wild 1',),
    '67P': (
        'Churyumov-Gerasimenko',
        '丘留莫夫-格拉西缅科',
        '丘留莫夫-格拉西緬科',
        '楚留莫夫-格拉西缅科',
        '楚留莫夫-格拉西緬科',
        '丘里奥莫夫-格拉西缅科',
    ),
    '73P': ('Schwassmann-Wachmann 3', 'Schwassmann-Wachmann III', 'SW3'),
    '81P': ('Wild 2', 'Wild II', '怀尔德2号'),
    '95P': ('Chiron', '凯龙星', '凱龍星', '1977 UB'),
    '96P': ('Machholz 1',),
    '103P': ('Hartley 2', 'Hartley II', '哈特雷二号'),
    '107P': ('Wilson-Harrington',),
    '109P': ('Swift-Tuttle',),
    '122P': ('1995 S1',),
    '133P': ('Elst-Pizarro', 'Elst-Pizzaro', '埃尔斯特-皮萨罗'),
    '153P': ('Ikeya-Zhang', '池谷-张', 'C/2002 C1', '2002 C1'),
    '166P': ('2001 T4',),
    '171P': ('P/1998 W1', 'C/1998 W1', '1998 W1', 'Spahr 2'),
    '174P': ('Echeclus',),
    '176P': ('1999 RE70',),
    '212P': ('2000 YN30',),
    '238P': ('P/2005 U1', '2005 U1'),
    '242P': ('P/1998 U4', 'C/1998 U4', '1998 U4', 'Spahr 1'),
    '252P': ('2000 G1',),
    '259P': ('P/2008 R1', '2008 R1'),
    '260P': ('2012 K2',),
    '282P': ('2003 BM80',),
    '288P': ('2006 VW139', 'P/2006 VW139'),
    '289P': ('Blanpain',),
    '311P': ('P/2013 P5', '2013 P5'),
    '313P': ('P/2014 S4', '2014 S4'),
    '324P': ('P/2010 R2', '2010 R2'),
    '331P': ('P/2012 F5', '2012 F5'),
    '332P': ('P/2010 V1', 'Ikeya-Murakami', '2010 V1'),
    '358P': ('P/2012 T1', '2012 T1'),
    '362P': ('2008 GO98',),
    '433P': ('2005 QN173',),
    'D/1993 F2': ('Shoemaker-Levy 9', 'Shoemaker-Levy IX', 'SL9', '苏梅克-列维9号'),
    'C/1965 S1': ('Ikeya-Seki', '池谷-关'),
    'C/1995 O1': ('Hale-Bopp', '海尔-波普', '海爾-波普'),
    'C/1996 B2': ('Hyakutake', '百武彗星'),
    'C/2007 N3': ('鹿林彗星', 'Comet Lulin'),
    'C/2012 S1': ('Comet ISON', 'ISON彗星', 'D/2012 S1'),
    'C/2013 A1': ('Comet Siding Spring',),
    'C/2014 UN271': ('Bernardinelli-Bernstein', '2014 UN271'),
    'C/2020 F3': ('Comet NEOWISE', '新智彗星'),
    'C/2021 A1': ('Comet Leonard', 'D/2021 A1'),
    'C/2023 A3': ('Tsuchinshan-ATLAS', '紫金山-阿特拉斯'),
    'P/2003 T12': ('2012 A3', 'P/2012 A3'),
    'P/2019 LD2': ('2019 LD2',),
    'C/2023 RS61': ('2023 RS61',),
    '(3200) Phaethon': ('法厄同', '法厄頓', '1983 TB'),
    '(10199) Chariklo': ('凯瑞珂', '卡里克洛', '1997 CU26'),
    '(162173) Ryugu': ('龙宫', '龍宮', 'リュウグウ', '1999 JU3'),
    '(101955) Bennu': ('贝努', '貝努', '本努', '1999 RQ36'),
    '(25143) Itokawa': ('丝川', '糸川', '1998 SF36'),
    '(99942) Apophis': ('阿波菲斯', '2004 MN4'),
    '(65803) Didymos': ('迪迪莫斯',),
    'Dimorphos': ('Dimorphos', '迪莫弗斯', '迪莫福斯'),
    '(6478) Gault': ('高尔特小行星',),
    '(596) Scheila': ('谢拉小行星',),
    '(1) Ceres': ('谷神星',),
    '(4) Vesta': ('灶神星',),
    '(28978) Ixion': ('2001 KX76',),
    '(38628) Huya': ('2000 EB173',),
    '(90377) Sedna': ('塞德娜', '2003 VB12'),
    '(90482) Orcus': ('2004 DW',),
    '(136108) Haumea': ('妊神星', '2003 EL61'),
    '(136472) Makemake': ('鸟神星',),
    '(136199) Eris': ('阋神星', '2003 UB313'),
    '(486958) Arrokoth': ('2014 MU69', 'Ultima Thule'),
}

# A registered minor-planet number alone is only recognized when formatted
# as "(number)", or explicitly called an asteroid. Bare years aren't IDs.
_DUAL = {
    '2060': '95P',
    '4015': '107P',
    '7968': '133P',
    '60558': '174P',
    '118401': '176P',
    '323137': '282P',
    '300163': '288P',
    '457175': '362P',
    '248370': '433P',
}
_MINOR = {
    '24': 'Themis',
    '32': 'Pomona',
    '65': 'Cybele',
    '145': 'Adeona',
    '433': 'Eros',
    '624': 'Hektor',
    '704': 'Interamnia',
    '911': 'Agamemnon',
    '1173': 'Anchises',
    '1474': 'Beira',
    '1627': 'Ivar',
    '2201': 'Oljato',
    '3552': 'Don Quixote',
    '4179': 'Toutatis',
    '5145': 'Pholus',
    '8405': 'Asbolus',
    '28978': 'Ixion',
    '38628': 'Huya',
    '54598': 'Bienor',
    '65489': 'Ceto',
    '20000': 'Varuna',
    '50000': 'Quaoar',
    '62412': '2000 SY178',
    '196256': '2003 EH1',
    '155140': '2005 UD',
    '523599': '2003 RM',
    '18916': '2000 OG44',
    '139359': '2001 ME1',
    '145453': '2005 RR43',
    '148975': '2001 XA255',
    '310071': '2010 KR59',
    '316179': '2010 EN65',
    '309239': '2007 RW10',
    '95626': '2002 GZ32',
    '422699': '2000 PD3',
    '446816': '2000 EE38',
    '523822': '2012 DG61',
    '6993': '1995 BJ4',
    '875163': '1998 SH2',
}
for _num, _designation in _MINOR.items():
    _NAMES.setdefault(f'({_num}) {_designation}', ())

_DASH = re.compile('[–—−‐‑‒﹣－-]+')
_SPACE = re.compile(r'\s+')


def _clean(value):
    text = unicodedata.normalize('NFKC', value)
    text = _DASH.sub('-', text)
    text = re.sub(r'<[^>]{1,30}>', '', text)
    text = re.sub(r'\\(?:mathrm|text|rm)\b', '', text)
    text = re.sub(r'[{}$_]', '', text)
    return _SPACE.sub(' ', text).strip()


def _key(text):
    return re.sub(r"[-./\s'ʻ’‘\x60]", '', _clean(text)).casefold()


_NUMBERS = dict(_DUAL)
_ALIASES = {}
for _canonical, _names in _NAMES.items():
    _numbered = re.fullmatch(r'\((\d+)\) (.+)', _canonical)
    if _numbered:
        _NUMBERS[_numbered[1]] = _canonical
        _names += (_numbered[2],)
    for _name in (_canonical,) + _names:
        _ALIASES[_key(_name)] = _canonical
    if _canonical[1:2] == '/':
        _ALIASES.setdefault(_key(_canonical[2:]), _canonical)


@lru_cache(maxsize=4096)
def _all_aliases(name):
    out = [name, *_NAMES.get(name, ())]
    numbered = re.fullmatch(r'\((\d+)\) (.+)', name)
    if numbered:
        out += [numbered[2], numbered[1], f'{numbered[1]} {numbered[2]}']
    out += [n for n, value in _DUAL.items() if value == name]
    if re.match(r'^[A-Z]/\d{4} ', name):
        out += [name[2:]]
    if re.fullmatch(r'\d+P', name) and name in _NAMES:
        first = _NAMES[name][0]
        if first[0].isalpha() and '/' not in first:
            out.append(f'{name}/{first}')
    return tuple(dict.fromkeys(out))


def aliases_for(name):
    """The display name, designations and equivalent names for local search."""
    return list(_all_aliases(name))


# Delimit on Latin letters and digits (not \b) so IDs beside CJK text match.
_LEFT = r'(?<![A-Za-z0-9])'
_RIGHT = r'(?![A-Za-z0-9])'
_NUMBERED_COMET = re.compile(_LEFT + r'([1-9]\d{0,3})([PI]|D(?=\s*/[A-Z]))' + _RIGHT, re.I)
_RENAMED = re.compile(_LEFT + r'([PACDXI])\s*/\s*(-?\d{3,4})\s*([A-Z]{1,2})\s*(\d{1,4})' + _RIGHT, re.I)
_BARE = re.compile(_LEFT + r'((?:1[89]|20)\d\d)\s*([A-HJ-Y][A-HJ-Z]?)\s*(\d{1,4})' + _RIGHT)
_TWO_LETTERS = re.compile(_LEFT + r'((?:1[89]|20)\d\d)\s*([A-HJ-Y][A-HJ-Z])' + _RIGHT + r'(?!\s*[0-9])')
_ASTEROID_ID = re.compile(
    r'\(([1-9]\d{2,6})\)|(?:小行星|asteroid\s+)(?:编号|no\.?\s*)?([1-9]\d{2,6})' + _RIGHT, re.I
)
_NEW_MINOR = re.compile(r'\(([1-9]\d{2,6})\)\s*([A-Z][a-z]{2,}[A-Za-z-]*)' + _RIGHT)

_NEEDS_CONTEXT = {'Halley', 'Encke', 'Holmes', 'Olbers', 'Finlay', 'Biela', 'Themis'}


def _name_pattern(term):
    word = _clean(term)
    left = _LEFT if re.search(r'^[A-Za-z0-9]', word) else ''
    right = _RIGHT if re.search('[A-Za-z0-9]$', word) else ''
    return left + r'[- ]*'.join(map(re.escape, re.split('[- ]', word))) + right


def _name_aliases():
    for name, aliases in _NAMES.items():
        if name.startswith('('):
            aliases += (name.split(' ', 1)[1],)
        for alias in aliases:
            if alias in _NEEDS_CONTEXT or re.match(r'^(?:\d|[PCAD]/)', alias):
                continue
            yield alias


_NAMES_RE = re.compile(
    '|'.join(map(_name_pattern, sorted(set(_name_aliases()), key=lambda n: (-len(n), n)))), re.I
)
_AMBIGUOUS = re.compile(_LEFT + '(' + '|'.join(sorted(_NEEDS_CONTEXT)) + ')' + _RIGHT, re.I)
_OBJECT_CONTEXT = re.compile(
    r'comets?|彗星|asteroids?|小行星|(?:[1-9]\d*[PD])/|(?:^|\D)24\)? Themis', re.I
)


def _objects(field):
    seen = set()

    def add(token):
        seen.add(_ALIASES.get(_key(token), token))

    for n, kind in _NUMBERED_COMET.findall(field):
        add(n + kind.upper())
    occupied = set()
    for m in _RENAMED.finditer(field):
        prefix, year, letters, number = m.groups()
        token = f'{year} {letters.upper()}{number}'
        add(prefix.upper() + '/' + token)
        occupied.add(token)
    for year, letters, number in _BARE.findall(field):
        if letters == 'TO' and 1800 <= int(number) <= 2099:
            continue
        token = f'{year} {letters}{number}'
        if token not in occupied:
            add(token)
    for year, letters in _TWO_LETTERS.findall(field):
        if letters not in {
            'AD',
            'BC',
            'CE',
            'UT',
            'JD',
            'TO',
            'IN',
            'AU',
            'HR',
            'WD',
            'HD',
            'OF',
            'AT',
            'ON',
            'AN',
            'BY',
            'AS',
            'NO',
            'MY',
        }:
            add(f'{year} {letters}')
    for a, b in _ASTEROID_ID.findall(field):
        n = a or b
        if n in _NUMBERS:
            seen.add(_NUMBERS[n])
    for n, word in _NEW_MINOR.findall(field):
        if (
            n not in _NUMBERS
            and not 1800 <= int(n) <= 2100
            and word
            not in {
                'The',
                'And',
                'From',
                'For',
                'Using',
                'New',
                'Observations',
                'Study',
                'Detection',
                'Results',
            }
        ):
            seen.add(f'({n}) {word}')
    for name in _NAMES_RE.finditer(field):
        add(name[0])
    for m in _AMBIGUOUS.finditer(field):
        if re.match(r'[- ]*(?:type|family|like|class|group|型|类|族|家族|相关)', field[m.end() :], re.I):
            continue
        if m[0] == field or _OBJECT_CONTEXT.search(field):
            add(m[0])
    return seen


# Broad subject terms reflect the contents of titles/tags, not an orbital
# determination. In particular an unnumbered C/ object is not necessarily
# a long-period comet. Coverage aliases are kept separate from this index.
_TOPICS = {
    '长周期彗星与奥尔特云': r'long[- ]period comet|dynamically new comet|oort[- ]cloud|\bLPCs?\b|长周期彗星|奥[尔爾]?特云|[歐欧]特云|Oort\s*云|动态新彗星',
    '周期彗星': r'\b(?:short[- ]period|periodic|jupiter[- ]family|halley[- ]type) comets?|\b(?:JFCs?|HTCs?)\b|(?<![长非])周期彗星|木星族|哈雷型|Halley\s*型',
    '掠日彗星': r'\b(?:sungraz\w*|sunskirt\w*|Kreutz)\b|掠日彗星|克鲁兹族',
    '暗彗星与休眠彗星': r'\b(?:dark|extinct|dormant) comets?\b|暗彗星|休眠彗星|熄灭彗星',
    '主带彗星与活跃小行星': r'\b(?:main[- ]belt comets?|MBCs?|(?:active|activated|disrupted|dust[- ]emitting|comet[- ]like) asteroids?|asteroid activity|rock comets?)\b|主带彗星|活[动跃性](?:近地|主带)?小行星|岩彗星|小行星活动',
    '星际天体': r'\binterstellar (?:objects?|interlopers?|visitors?|asteroids?|comets?|bodies|planetesimals?)\b|星际(?:彗星|小?天体|来客|小行星)',
    '半人马与海王星外天体': r'\b(?:centaurs?|trans[- ]?neptunian|TNOs?|KBOs?|kuiper[- ]belt|scattered[- ]disc|scattered[- ]disk|plutinos?)\b|半人马(?!座)|海王星外|柯伊伯带|古柏带|古伯带',
    '系外彗星': r'exo[- ]?comet|extrasolar comets?|系外彗星|蒸发小天体',
    '小行星': r'\b(?:asteroid\w*|minor planets?|NEAs?|NEOs?|trojans?)\b|小行星|近地天体|特洛伊|astéroïde',
    '流星体': r'\b(?:meteors?|meteoroid\w*|fireballs?|bolides?|geminids?|perseids?|leonids?)\b|流星|火球',
    '气体与成分': r'\b(?:gas|gaseous|outgass\w*|volatile\w*|abundance\w*|chem\w*|molecul\w*|composit\w*|isotop\w*|water|organics?)\b'
    r'|(?<![a-zA-Z0-9])(?:HCN|CO2?|CN|NH3|H2O|O2|CH4)(?![-a-zA-Z0-9])'
    r'|气体|产气|释气|排气|气相|分子|水冰|水汽|水蒸气|挥发物|化学|丰度|有机物|同位素|成分|组分|一氧化碳|二氧化碳',
    '尘埃与彗尾': r'\b(?:dust\w*|tails?|antitails?|grains?|particles?|dust[- ]trails?)\b|彗尘|尘|彗尾|反尾|粒径',
    '热物理与升华': r'thermo[- ]?physic|sublimat|outgass|\bthermal\b|temperature|desorption|热物理|热惯量|热模型|热演化|热传导|热效应|温度|升华|解吸',
    '活动与爆发': r'\b(?:outbursts?|activity|active|activation|reactivation|jets?|erupt\w*|explosions?|fragment\w*|disintegrat\w*|splitting|mass loss|outgass\w*)\b|活动|活跃|爆发|喷发|喷流|碎裂|解体|分裂|释气|再活化',
    '彗核与表面': r'\b(?:nucleus|nuclei|surfaces?|subsurface|regolith|morpholog\w*|topograph\w*|terrain\w*|shapes?|rotation\w*|spin)\b|彗核|表面|地形|地貌|自转|核形|形状|表层|风化层',
    '轨道与动力学': r'\b(?:orbits?|orbital|dynamical|dynamics|non[- ]?gravitational|resonan\w*|trajector\w*|ephemer\w*|perturb\w*|Yarkovsky|YORP)\b|轨道|动力学|非引力|共振|定轨|星历|摄动|潮汐|轨迹',
    '观测与测量': r'\b(?:observ\w*|spectr\w*|photomet\w*|polarim\w*|occultation\w*|light[- ]?curves?|measurements?|astrometr\w*|surveys?|detection|images?|imaging|telescopes?|radar|JWST|HST|ALMA)\b|观测|监测|光谱|成像|测光|光度|偏振|掩星|光变|测量|巡天|雷达|望远镜|探测',
    '任务与仪器': r'\b(?:mission\w*|spacecraft|flyby|rendezvous|instrument\w*|landers?|cubesats?|Rosetta|OSIRIS|DART|JWST|ALMA|Hayabusa2|LUMIO|MIDAS|DELPHINUS|Comet Interceptor|Deep Impact)\b|任务|仪器|探测器|着陆|飞越|交会|相机|卫星|罗塞塔|罗赛塔',
    '撞击与溅射': r'\b(?:(?<!deep )impact(?! of\b| on\b)|impacts|impactors?|collisions?|collisional|ejecta|crater\w*|sputter\w*|DART)\b|撞击|冲撞|碰撞|溅射|抛射|撞坑',
    '等离子体与太阳风': r'\b(?:plasma\w*|magnet\w*|solar[- ]wind|ionosph\w*)\b|等离子|电离层|太阳风|磁场|磁层',
    '算法与图像处理': r'\b(?:algorithms?|image processing|machine learning|deep learning|neural networks?|automated detection)\b|图像处理|影像处理|自动检测|自动识别|算法|深度学习|机器学习|神经网络',
    '发光效率与光变': r'\b(?:luminous efficien\w*|light[- ]?curves?)\b|发光效率|光变|闪光持续时间',
    '历史记录与辨识': r'\bhistorical\b|编年记录|历史档案|历史彗星|史料|研究史',
    '物质起源与演化': r'\b(?:formation|origins?|evolution|primordial|protoplanetary)\b|天体形成|形成条件|起源|演化|物质继承',
    '数值与实验研究': r'\b(?:numerical|numerically|experiment\w*|laborator\w*|simulat\w*)\b|实验|数值|模拟|仿真',
    '争议假说': r'\bpanspermia\b|争议|泛种|未证实主张|非共识',
}
_RULES = {label: re.compile(pattern, re.I) for label, pattern in _TOPICS.items()}
_LUNAR_LABELS = {
    'observation': '月闪观测',
    'mission': '任务与仪器',
    'flux': '流星体',
    'instrument': '任务与仪器',
}
_SIMULATIONS = {'physics': '物理建模', 'lab': '实验室模拟', 'observing': '观测仿真'}
_MBC = {
    '133P',
    '176P',
    '238P',
    '259P',
    '288P',
    '311P',
    '313P',
    '324P',
    '331P',
    '358P',
    '433P',
    '(6478) Gault',
    '(596) Scheila',
    '(3200) Phaethon',
}
_OUTER = {
    '29P',
    '39P',
    '95P',
    '166P',
    '174P',
    '(10199) Chariklo',
    '(5145) Pholus',
    '(8405) Asbolus',
    '(54598) Bienor',
    '(65489) Ceto',
    '(38628) Huya',
    '(20000) Varuna',
    '(50000) Quaoar',
    '(90377) Sedna',
    '(90482) Orcus',
    '(136108) Haumea',
    '(136472) Makemake',
    '(136199) Eris',
    '(486958) Arrokoth',
    '(28978) Ixion',
}
_SIMPLIFY = str.maketrans(
    '長週雲奧際體帶馬躍動觀測氣塵軌熱發閃學儀轉機擊陽衛顆數據噴',
    '长周云奥际体带马跃动观测气尘轨热发闪学仪转机击阳卫颗数据喷',
)


def classify(paper, source):
    """Return stable, de-duplicated object and subject facets for one source row."""
    tags = paper.get('tags') or []
    fields = [
        paper.get(k) or ''
        for k in ('title', 'zhTitle', 'preprintTitle', 'registryTitle', 'categoryLabel', 'topic')
    ]
    fields.extend([tags] if isinstance(tags, str) else tags)
    cleaned = [_clean(field) for field in fields if field]
    objects = set()
    for field in cleaned:
        objects.update(_objects(field))
    # This telegram's archived English title has a conflicting designation.
    # The existing editor note and MPEC 2020-P11 explicitly correct it.
    if paper.get('bibcode') == '2020CBET.4823....1W' and 'P/2020 O3' in objects:
        objects.discard('P/2020 F3')
    # A tag may repeat a provisional designation without its comet prefix.
    for name in list(objects):
        if name[1:2] == '/':
            objects.discard(name[2:])

    text = ' | '.join(cleaned).translate(_SIMPLIFY)
    topics = {k for k, rule in _RULES.items() if rule.search(text)}
    if any(re.match(r'^[1-9]\d*I(?:/|$)', n) for n in objects):
        topics.add('星际天体')
    if any(re.fullmatch(r'\d+P', n) or n.startswith('P/') for n in objects):
        topics.add('周期彗星')
    if objects & _MBC:
        topics.add('主带彗星与活跃小行星')
    if objects & _OUTER:
        topics.add('半人马与海王星外天体')
    if any(n.startswith('(') and n not in _OUTER for n in objects):
        topics.add('小行星')
    if source == 'lunar':
        topics.discard('彗核与表面')
        # Don't make a second simulation count from loose keyword matches.
        topics.discard('数值与实验研究')
        topics.add('月闪')
        label = _LUNAR_LABELS.get(paper.get('category'))
        if label:
            topics.add(label)
        if paper.get('simulation'):
            topics.add('月闪模拟')
            topics.update(_SIMULATIONS[s] for s in paper['simulation'] if s in _SIMULATIONS)
    return sorted(objects), sorted(topics)
