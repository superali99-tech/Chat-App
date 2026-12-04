/** ISO country, German name and dialling code (subset, sorted by name; any +code can also be typed). */
export const COUNTRIES: { iso: string; name: string; dial: string }[] = [
  ['AF', 'Afghanistan', '93'], ['EG', 'Ägypten', '20'], ['AL', 'Albanien', '355'], ['DZ', 'Algerien', '213'], ['AR', 'Argentinien', '54'],
  ['AM', 'Armenien', '374'], ['AU', 'Australien', '61'], ['AZ', 'Aserbaidschan', '994'], ['BD', 'Bangladesch', '880'], ['BE', 'Belgien', '32'],
  ['BA', 'Bosnien und Herzegowina', '387'], ['BR', 'Brasilien', '55'], ['BG', 'Bulgarien', '359'], ['CL', 'Chile', '56'], ['CN', 'China', '86'],
  ['DK', 'Dänemark', '45'], ['DE', 'Deutschland', '49'], ['EE', 'Estland', '372'], ['FI', 'Finnland', '358'], ['FR', 'Frankreich', '33'],
  ['GE', 'Georgien', '995'], ['GH', 'Ghana', '233'], ['GR', 'Griechenland', '30'], ['GB', 'Großbritannien', '44'], ['IN', 'Indien', '91'],
  ['ID', 'Indonesien', '62'], ['IQ', 'Irak', '964'], ['IR', 'Iran', '98'], ['IE', 'Irland', '353'], ['IS', 'Island', '354'],
  ['IL', 'Israel', '972'], ['IT', 'Italien', '39'], ['JP', 'Japan', '81'], ['JO', 'Jordanien', '962'], ['CA', 'Kanada', '1'],
  ['KZ', 'Kasachstan', '7'], ['KE', 'Kenia', '254'], ['CO', 'Kolumbien', '57'], ['XK', 'Kosovo', '383'], ['HR', 'Kroatien', '385'],
  ['LV', 'Lettland', '371'], ['LB', 'Libanon', '961'], ['LI', 'Liechtenstein', '423'], ['LT', 'Litauen', '370'], ['LU', 'Luxemburg', '352'],
  ['MY', 'Malaysia', '60'], ['MT', 'Malta', '356'], ['MA', 'Marokko', '212'], ['MX', 'Mexiko', '52'], ['MD', 'Moldau', '373'],
  ['ME', 'Montenegro', '382'], ['NZ', 'Neuseeland', '64'], ['NL', 'Niederlande', '31'], ['NG', 'Nigeria', '234'], ['MK', 'Nordmazedonien', '389'],
  ['NO', 'Norwegen', '47'], ['AT', 'Österreich', '43'], ['PK', 'Pakistan', '92'], ['PH', 'Philippinen', '63'], ['PL', 'Polen', '48'],
  ['PT', 'Portugal', '351'], ['RO', 'Rumänien', '40'], ['RU', 'Russland', '7'], ['SA', 'Saudi-Arabien', '966'], ['SE', 'Schweden', '46'],
  ['CH', 'Schweiz', '41'], ['RS', 'Serbien', '381'], ['SG', 'Singapur', '65'], ['SK', 'Slowakei', '421'], ['SI', 'Slowenien', '386'],
  ['ES', 'Spanien', '34'], ['ZA', 'Südafrika', '27'], ['KR', 'Südkorea', '82'], ['SY', 'Syrien', '963'], ['TH', 'Thailand', '66'],
  ['CZ', 'Tschechien', '420'], ['TN', 'Tunesien', '216'], ['TR', 'Türkei', '90'], ['UA', 'Ukraine', '380'], ['HU', 'Ungarn', '36'],
  ['AE', 'Vereinigte Arabische Emirate', '971'], ['US', 'Vereinigte Staaten', '1'], ['VN', 'Vietnam', '84'], ['CY', 'Zypern', '357'],
].map(([iso, name, dial]) => ({ iso, name, dial }));

export function guessCountry(): string {
  const lang = navigator.language || 'de-DE';
  const region = lang.split('-')[1]?.toUpperCase();
  if (region && COUNTRIES.some((c) => c.iso === region)) return region;
  return 'DE';
}

export function flag(iso: string) {
  return iso.replace(/./g, (c) => String.fromCodePoint(127397 + c.charCodeAt(0)));
}

/** Country of a phone number in international format (+49… → DE), for reading national numbers of the address book. */
export function countryOfPhone(phone: string | null | undefined): string {
  const digits = (phone ?? '').replace(/[^\d+]/g, '');
  if (!digits.startsWith('+')) return guessCountry();
  const preferred: Record<string, string> = { '1': 'US', '7': 'RU', '44': 'GB' };
  for (let len = 4; len >= 1; len--) {
    const dial = digits.slice(1, 1 + len);
    if (preferred[dial]) return preferred[dial];
    const c = COUNTRIES.find((x) => x.dial === dial);
    if (c) return c.iso;
  }
  return guessCountry();
}
