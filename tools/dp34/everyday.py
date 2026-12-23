"""What people call the DP's divisions (layer 11 VILLAGE_NAME). Outlines are the city's; pieces are only joined, but for
the cuts in SPLIT, which are ours and follow streets.
None: a leftover strip, joined to the district it shares most border with."""
def _(name, s): return {v: name for v in s.split('|')}
NAME = {
    **_('Fort', 'FORT'), **_('Colaba', 'COLABA'), **_('Bhuleshwar', 'BHULESHWAR'), **_('Girgaon', 'GIRGAON'), **_('Dongri', 'MANDVI'), **_('Masjid Bunder', 'PRINCESS DOCK'),
    **_('Mazgaon', 'MAZGAON'), **_('Byculla', 'BYCULLA'), **_('Tardeo', 'TARDEO'), **_('Malabar Hill', 'MALABAR HILL'), **_('Lower Parel', 'LOWER PAREL'), **_('Worli', 'WORLI'),
    **_('Parel', 'PAREL-SEWERI'), **_('Dadar East', 'DADAR-NAIGAON'), **_('Matunga', 'MATUNGA'), **_('Mahim', 'MAHIM'), **_('Dharavi', 'DHARAVI'), **_('Sion', 'SION'), **_('Wadala', 'SALT PAN'),
    **_('Bandra West', 'BANDRA-A|BANDRA-B|BANDRA-C|BANDRA-F'), **_('Khar West', 'BANDRA-D|BANDRA-E'), **_('Santacruz West', 'BANDRA-G|BANDRA-H'), **_('Santacruz East', 'BANDRA-I|KOLEKALYAN'),
    **_('Bandra East', 'BANDRA-EAST'), **_('BKC', 'KOLEKALYAN UNIVERSITY'), **_('Kurla West', 'KURLA - 1|KURLA - 2|KURLA - 4'), **_('Kurla East', 'KURLA - 3'),
    **_('Vile Parle East', 'BRAMHANWADA|VILE PARLE'), **_('Juhu', 'JUHU'), **_('Versova', 'VERSOVA'), **_('Oshiwara', 'OSHIWARA'), **_('Andheri West', 'ANDHERI|AMBIVALI'),
    **_('Andheri East', 'GUNDAVALI|CHAKALA|MULGAON|KONDIVATA|VYARAVALI|MOGRA|PRAJAPUR|MAROL|BAPNALA|SAHAR'), **_('Saki Naka', 'MOHILI'), **_('Asalpha', 'ASALPE'), **_('Chandivali', 'CHANDIVALI|SAKI'),
    **_('Powai', 'POWAI|PASPOLI|TIRANDAZ|KOPRI|TUNGWE'), **_('Jogeshwari East', 'MAJAS|ISMALIA'), **_('Jogeshwari West', 'BANDIVALI'),
    **_('Goregaon East', 'GOREGAON|PAHADI GOREGAON-E|PAHADI EKSAR|CHINCHAVALI|DINDOSHI'), **_('Goregaon West', 'PAHADI GOREGAON-W'), **_('Aarey Colony', 'AAREY|MAROL MAROSHI'), **_('National Park', 'SAAI|KLERABAD|GUNDGAON'),
    **_('Malad East', 'MALAD-E|KURAR'), **_('Malad West', 'MALAD-SOUTH|MALAD-NORTH|VALNAI'), **_('Malvani', 'MALVANI'), **_('Marve', 'MARVE'), **_('Madh Island', 'MADH|ERANGAL|DARAVALI|AAKSE'),
    **_('Kandivali East', 'AKURLI|WADHWAN|POISAR'), **_('Kandivali West', 'KANDIVALI|CHARKOP'), **_('Borivali West', 'BORIVALI|SHIMPAVALI|EKSAR'), **_('Borivali East', 'KANHERI|MAGATHANE'),
    **_('Dahisar East', 'DAHISAR'), **_('Dahisar West', 'MANDPESHWAR-N'), **_('Gorai', 'GORAI'), **_('Manori', 'MANORI'), **_('Vidyavihar', 'KIROL'), **_('Ghatkopar', 'GHATKOPAR|GHATKOPAR KIROL'),
    **_('Vikhroli East', 'VIKHROLI|HARIYALI-E'), **_('Vikhroli West', 'HARIYALI-W'), **_('Kanjurmarg East', 'KANJUR-E'), **_('Bhandup West', 'KANJUR-W|BHANDUP-W'), **_('Bhandup East', 'BHANDUP-E'), **_('Nahur', 'NAHUR'),
    **_('Mulund East', 'MULUND-E'), **_('Mulund West', 'MULUND-W'), **_('Chembur', 'CHEMBUR|MARAVALI|WADHAVALI|BORLA'), **_('Govandi', 'DEONAR'), **_('Mankhurd', 'MANKHURD|MANDALE'), **_('Trombay', 'TROMBAY'), **_('Mahul', 'MAHUL|ANIK'),
    'MANDPESHWAR-S': None, 'PARIGHIKARI': None, '': None, 'NONE': None,
}
# one division, several areas: the piece at this point (lat, lon) goes by another name
PIECE = [
    (19.1022, 72.8503, 'Vile Parle East'), (19.1008, 72.8384, 'Vile Parle West'), (19.0878, 72.8403, 'Vile Parle West'), (19.1207, 72.8481, 'Andheri East'), (19.1290, 72.8474, 'Jogeshwari West'), (19.1377, 72.8502, 'Jogeshwari East'),
    (19.1482, 72.8447, 'Goregaon West'), (19.1081, 72.8878, 'Saki Naka'), (19.0502, 72.9116, 'Govandi'), (19.0583, 72.8594, 'BKC'),
    (19.2349, 72.8570, 'Borivali East'), (19.2495, 72.8482, 'Dahisar West'), (19.2347, 72.8669, 'Borivali East'), (19.1100, 72.9222, 'Vikhroli West'), (19.2008, 72.9217, 'National Park'),
    # strips on the far side of a line or inside another area
    *[(a, b, None) for a, b in ((19.1805, 72.8454), (19.1870, 72.8573), (19.1869, 72.8557), (19.1800, 72.8512), (19.0731, 72.9011), (19.1434, 72.9633), (19.1517, 72.9560), (19.1514, 72.9535))],
]
# not official, in this order: (district, where its south part goes, the cut from west to east as lat, lon)
SPLIT = [
    # Pandurang Naik Marg, then Bal Govind Das Road: 55 of the 56 mapped postcodes fall on their side (400016 Mahim, 400028 Dadar West)
    ('Mahim', 'Dadar West', [(19.03095, 72.83726), (19.03022, 72.83851), (19.02944, 72.83986), (19.02856, 72.84137), (19.02816, 72.84137), (19.02610, 72.84335), (19.02585, 72.84391), (19.02544, 72.84489), (19.02514, 72.84563)]),
    # Dharavi's tail between the two railways: Dadar station below Tilak Bridge, then the workshops below Takandas Kataria Marg
    ('Dharavi', 'Dadar West', [(19.02070, 72.84340), (19.02030, 72.84400), (19.02010, 72.84420), (19.01920, 72.84560)]),
    ('Dharavi', 'Matunga', [(19.03030, 72.84800), (19.03060, 72.84850), (19.03120, 72.84900), (19.03230, 72.84970), (19.03380, 72.85080), (19.03440, 72.85140), (19.03440, 72.85180), (19.03390, 72.85300)]),
]
# the areas inside a large district: its divisions, by the name of the best-known place in each (the official name where none is)
AREA = {
    'BANDRA-A': 'Bandra Station', 'BANDRA-B': 'Bandstand', 'BANDRA-C': 'Pali Hill', 'BANDRA-F': 'Linking Road', 'BANDRA-I': 'Prabhat Colony', 'KOLEKALYAN': 'Kalina',
    'KURLA - 1': 'Jarimari', 'KURLA - 2': 'Kamani', 'KURLA - 4': 'Kurla Station', 'ANDHERI': 'D N Nagar', 'AMBIVALI': 'Amboli', 'MULGAON': 'MIDC', 'KONDIVATA': 'Kondivita', 'VYARAVALI': 'SEEPZ',
    'TUNGWE': 'Tunga', 'PAHADI GOREGAON-E': 'Pahadi', 'PAHADI EKSAR': 'Goregaon Station', 'CHINCHAVALI': 'Gokuldham', 'DINDOSHI': 'Yashodham', 'AAREY': 'Aarey', 'SAAI': 'Sai',
    'MALAD-SOUTH': 'Malad West', 'MALAD-NORTH': 'Malad West', 'MALAD-E': 'Malad East', 'VALNAI': 'Orlem', 'AAKSE': 'Aksa', 'SHIMPAVALI': 'Kora Kendra', 'VIKHROLI': 'Godrej', 'HARIYALI-E': 'Kannamwar Nagar',
    'KANJUR-W': 'Kanjur', 'BHANDUP-W': 'Bhandup', 'WADHAVALI': 'Wadavli', 'MANDALE': 'Mandala', 'KOLEKALYAN UNIVERSITY': 'BKC', 'PARIGHIKARI': 'BKC', 'GHATKOPAR KIROL': 'Ghatkopar',
}
# (district, division) where that differs
AREA_IN = {
    ('Borivali East', 'EKSAR'): 'Daulat Nagar', ('Borivali East', 'DAHISAR'): 'Rashtriya Udyan', ('Govandi', 'BORLA'): 'Govandi Village', ('Kandivali East', 'POISAR'): 'Thakur Village',
    ('National Park', 'POISAR'): 'Tulsi', ('Andheri East', 'ANDHERI'): 'Andheri Station', ('Vikhroli West', 'VIKHROLI'): 'Godrej Hillside',
}
