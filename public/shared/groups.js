// Abteilungen, Stichwort-Zuordnung und Standard-Märkte – genutzt von Server und App.

export const GROUPS = {
  lebensmittel: [
    'Obst & Gemüse', 'Brot & Backwaren', 'Kühlregal', 'Fleisch & Fisch', 'Tiefkühl',
    'Nudeln, Reis & Konserven', 'Backen & Gewürze', 'Frühstück', 'Süßes & Snacks', 'Getränke', 'Sonstiges'
  ],
  haushalt: ['Mitnehmen', 'Haushalt & Putzen', 'Drogerie', 'Sonstiges'],
  sonstiges: ['Sonstiges'] // freie Notizen, ohne Abteilungen
};

// Alte Abteilungen (vor der Feinaufteilung) – null = per Stichwort neu bestimmen
export const OLD_GROUPS = { 'Brot': 'Brot & Backwaren', 'Gewürze': 'Backen & Gewürze', 'Vorrat & Getränke': null };

const OEL = 'öl(?![a-zäöüß])';
// Reihenfolge zählt: der erste Treffer gewinnt.
const WORDS = {
  lebensmittel: [
    ['Nudeln, Reis & Konserven', /(brühe|fond\b|kokosmilch|\bdosen?\b|dosen|passiert|tomatenmark|currypaste|apfelmus|kichererbse|weiße bohnen|kidneybohnen|sojasauce|linsen)/i],
    ['Backen & Gewürze', new RegExp(`(\\bsalz\\b|pfeffer|paprikapulver|curry(?!paste)|kurkuma|kreuzkümmel|kümmel|zimt|muskat|chiliflocken|garam masala|lorbeer|nelke|vanill|backpulver|natron|gewürz|mehl|zucker|stärke|trockenhefe|kakaopulver|${OEL}|essig|balsamico|hefe.*trocken)`, 'i')],
    ['Fleisch & Fisch', /(fleisch|hack|huhn|hähnchen|pute|rind|schwein|speck|schinken|wurst|salami|lachs|thunfisch|fisch(?!stäbchen)|garnele|shrimp|bacon|chorizo|lamm|leberkäs)/i],
    ['Kühlregal', /(milch(?!reis|schoko)|sahne|schmand|crème|creme fra|joghurt|quark|butter(?!keks)|käse|parmesan|mozzarella|feta|halloumi|ricotta|frischkäse|\bei(er)?\b|tofu|gnocchi|blätterteig|pizzateig|\bhefe|grieche|hummus|aufstrich|margarine|skyr)/i],
    ['Tiefkühl', /(tiefkühl|\btk\b|gefroren|pommes|\beis\b|fischstäbchen|tk-|pizza)/i],
    ['Obst & Gemüse', /(kürbis|zwiebel|knoblauch|ingwer|tomate(?!nmark)|paprika(?!pulver)|karotte|möhre|kartoffel|spinat|salat|gurke|zucchini|aubergine|brokkoli|blumenkohl|kohl|lauch|porree|sellerie|pilz|champignon|apfel|äpfel|banane|zitrone|limette|orange|beere|trauben|birne|mango|ananas|petersilie|koriander|basilikum|schnittlauch|minze|dill|frühlingszwiebel|chili(?!flocken)|avocado|\bmais\b|erbse|bohne|rucola|fenchel|rote bete|süßkartoffel|obst|gemüse|radieschen|kiwi)/i],
    ['Brot & Backwaren', /(brot(?!aufstrich)|brötchen|semmel|toast|baguette|wrap|tortilla|fladenbrot|pita|croissant|brezel|breze|kuchen)/i],
    ['Frühstück', /(kaffee|\btee\b|müsli|haferflocken|cornflakes|marmelade|konfitüre|honig|nutella|nuss-nougat|erdnussbutter|sirup)/i],
    ['Süßes & Snacks', /(schoko|chips|keks|gummibär|riegel|süßigkeit|bonbon|nüsse|cracker|popcorn|salzstangen|studentenfutter|kekse)/i],
    ['Getränke', /(saft|wasser|sprudel|cola|limo|bier|wein(?!stein|essig)|sekt|schorle|eistee|smoothie|getränk|sodastream)/i],
    ['Nudeln, Reis & Konserven', /(reis|nudel|pasta|spaghetti|penne|lasagne|couscous|bulgur|quinoa|polenta|senf|ketchup|mayo|sauce|soße|pesto|oliven|kapern|mandel)/i]
  ],
  haushalt: [
    ['Mitnehmen', /(pfand|zylinder|leergut)/i],
    ['Drogerie', /(zahnpasta|zahnbürste|shampoo|duschgel|deo|toilettenpapier|klopapier|taschentücher|bullrichsalz|tabletten|pflaster|creme|seife|rasier|watte|tampon|binden|windel)/i],
    ['Haushalt & Putzen', /(spülmittel|waschmittel|müll|schwamm|lappen|backpapier|alufolie|frischhaltefolie|reiniger|spülmaschine|tabs|falle|glühbirne|batterie|kerze|servietten|küchenrolle)/i]
  ]
};

export const PANTRY_RE = new RegExp(`^(salz|pfeffer|${OEL}|olivenöl|wasser|zucker|mehl)`, 'i');

export const nameKey = name => String(name || '').trim().toLowerCase();

export function keywordGroup(name, tab = 'lebensmittel') {
  const hit = (WORDS[tab] || []).find(([, re]) => re.test(name));
  return hit ? hit[0] : null;
}

// Gelernte Zuordnung (Verlauf) schlägt Stichworte
export function classify(name, history, tab = 'lebensmittel') {
  const h = history && history[nameKey(name)];
  if (h && h.tab === tab && GROUPS[tab].includes(h.group)) return h.group;
  return keywordGroup(name, tab);
}

// Übliche Laufwege – Annahmen, in der App pro Markt änderbar
export const DEFAULT_MARKETS = [
  { id: 'aldi', name: 'Aldi', order: { lebensmittel: ['Obst & Gemüse', 'Brot & Backwaren', 'Nudeln, Reis & Konserven', 'Backen & Gewürze', 'Frühstück', 'Süßes & Snacks', 'Getränke', 'Kühlregal', 'Fleisch & Fisch', 'Tiefkühl', 'Sonstiges'], haushalt: ['Mitnehmen', 'Drogerie', 'Haushalt & Putzen', 'Sonstiges'] } },
  { id: 'lidl', name: 'Lidl', order: { lebensmittel: ['Obst & Gemüse', 'Brot & Backwaren', 'Kühlregal', 'Fleisch & Fisch', 'Nudeln, Reis & Konserven', 'Backen & Gewürze', 'Frühstück', 'Süßes & Snacks', 'Getränke', 'Tiefkühl', 'Sonstiges'], haushalt: ['Mitnehmen', 'Drogerie', 'Haushalt & Putzen', 'Sonstiges'] } },
  { id: 'rewe', name: 'Rewe', order: { lebensmittel: ['Obst & Gemüse', 'Brot & Backwaren', 'Fleisch & Fisch', 'Kühlregal', 'Nudeln, Reis & Konserven', 'Backen & Gewürze', 'Frühstück', 'Süßes & Snacks', 'Getränke', 'Tiefkühl', 'Sonstiges'], haushalt: ['Mitnehmen', 'Haushalt & Putzen', 'Drogerie', 'Sonstiges'] } },
  { id: 'edeka', name: 'Edeka', order: { lebensmittel: ['Obst & Gemüse', 'Brot & Backwaren', 'Fleisch & Fisch', 'Kühlregal', 'Nudeln, Reis & Konserven', 'Backen & Gewürze', 'Frühstück', 'Süßes & Snacks', 'Getränke', 'Tiefkühl', 'Sonstiges'], haushalt: ['Mitnehmen', 'Haushalt & Putzen', 'Drogerie', 'Sonstiges'] } }
];

// Gruppen eines Tabs in der Reihenfolge des Markts (unbekannte hinten anhängen)
export function orderedGroups(tab, market) {
  const base = GROUPS[tab];
  const order = (market && market.order && market.order[tab]) || base;
  return [...order.filter(g => base.includes(g)), ...base.filter(g => !order.includes(g))];
}

// Aus den Abhak-Reihenfolgen vergangener Einkäufe eine Reihenfolge ableiten
export function learnedOrder(learn, tab) {
  const trips = [...(learn?.trips || []), ...((learn?.cur?.groups?.length || 0) >= 3 ? [learn.cur.groups] : [])];
  const pos = {};
  for (const trip of trips) {
    const own = trip.filter(g => g.startsWith(tab + '/'));
    own.forEach((g, i) => { (pos[g] ||= []).push(own.length > 1 ? i / (own.length - 1) : 0); });
  }
  const seen = Object.keys(pos);
  if (!seen.length) return { trips: trips.length, order: null };
  const avg = g => pos[g].reduce((a, b) => a + b, 0) / pos[g].length;
  const known = seen.sort((a, b) => avg(a) - avg(b)).map(g => g.slice(tab.length + 1));
  return { trips: trips.length, order: [...known, ...GROUPS[tab].filter(g => !known.includes(g))] };
}
