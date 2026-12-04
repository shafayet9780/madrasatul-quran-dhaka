import { describe, expect, it } from 'vitest';
import { missingGlyphs } from './testing/print-fonts';
import { conductPageHtml, guardianCopyHtml, offlineFooterTemplate, offlineFormHtml, type OfflineData } from './offline-html';
import { buildSnapshot } from './snapshot';
import published from './testing/published-form.json';
import { liveFeeDocument } from './testing/live-form';
import { applyFormUpdates } from './updates-2027';

const snapshot = buildSnapshot({ ...(published as object), ...applyFormUpdates(published as never), fees: liveFeeDocument() } as never);
const data: OfflineData = {
  snapshot,
  school: { name: 'মাদরাসাতুল কুরআন', line: '', logo: null, phone: '01301226644', website: 'madrasatulquranbd.com' },
  whatsappQrSvg: '<svg id="qr"></svg>',
  fontCss: '',
};

describe('offline form (HTML)', () => {
  const html = offlineFormHtml(data);

  it('prints each class with its age range and the day ages are counted on', () => {
    expect(html).toMatch(/<span class="hint">\(বয়স [০-৯]+(–[০-৯]+)? বছর/);
    expect(html).toContain('<div class="hint">বয়স ধরা হয় ১ জানুয়ারি ২০২৭ তারিখে।</div>');
  });

  it('runs the chapters on from page 1 and closes with the pledges kept together, without the rules', () => {
    expect(html).not.toContain('class="page-break"');
    expect(html.match(/<section class="chapter first">/g)).toHaveLength(1);
    expect(html).toMatch(/\.keep\{break-inside:avoid\}/);
    expect(html).toContain('<section class="chapter keep pledge">');
    expect(html.indexOf('শিক্ষার্থীর তথ্য')).toBeLessThan(html.indexOf('অঙ্গীকার ও ঘোষণা'));
    expect(html).toContain('অভিভাবকদের আচরণবিধি পৃষ্ঠা ৫-এ দেওয়া আছে');
    expect(html).not.toContain('class="rules');
  });

  it('prints the code of conduct on a page of its own for the family to keep', () => {
    const page = conductPageHtml(data)!;
    const rules = snapshot.settings.conduct!.groups.flatMap((g) => g.rules);
    expect(page.match(/<li>/g)).toHaveLength(rules.length);
    expect(page).toContain('এই পৃষ্ঠাটি জমা দেবেন না, আপনার কাছে রাখুন');
    expect(page).toContain('ফর্মের পৃষ্ঠা ৪-এ');
    expect(conductPageHtml({ ...data, snapshot: { ...snapshot, settings: { ...snapshot.settings, conduct: undefined } } })).toBeNull();
  });

  it("stacks the child's names beside the photo frames and pairs short questions", () => {
    // The fixture mixes Unicode forms of Bengali, so compare normalised text.
    const page = html.normalize('NFC');
    const id = page.slice(page.indexOf('class="idgrid"'), page.indexOf('class="photos"'));
    // The names (gender, a choice, comes next and pairs with the date of birth below the frames).
    expect(id.match(/class="q"/g)).toHaveLength(2);
    expect(id).toContain('নাম (বাংলায়)'.normalize('NFC'));
    expect(id).toContain('Name (in English)');
    expect(id).not.toContain('class="pair"');
    const pairs = page.match(/<div class="pair">.*?<\/div><\/div><\/div>/g) ?? [];
    expect(pairs.some((p) => p.includes('(পিতা)'.normalize('NFC')) && p.includes('(মাতা)'.normalize('NFC')))).toBe(true);
  });

  it('numbers questions per chapter, notes conditions and leaves photos to the frames', () => {
    expect(html).toContain('৬. শিক্ষার্থী কি আগে কোনো শিক্ষা প্রতিষ্ঠানে পড়েছে?');
    expect(html).toContain('(৬-এ ‘হ্যাঁ’ হলে)');
    expect(html).toContain('(প্লে ছাড়া)');
    expect(html.match(/class="frame"/g)).toHaveLength(2);
  });

  it('prints only characters the embedded fonts have', () => {
    expect(missingGlyphs(html)).toEqual([]);
    expect(missingGlyphs(conductPageHtml(data)!)).toEqual([]);
    expect(missingGlyphs(guardianCopyHtml(data))).toEqual([]);
  });

  it('prints the line for “other” beside its tick box, not as a question of its own', () => {
    expect(html).toContain('অন্যান্য: <i class="line"');
    expect(html).not.toContain('কোথায় জেনেছেন লিখুন');
    expect(html).toContain('ADHD');
    expect(html).not.toContain('গোপন');
  });

  it('prints the health details under the yes/no, not as a question of its own', () => {
    expect(html).toContain('<div class="follow"><span>‘হ্যাঁ’ হলে, সমস্যাটি সম্পর্কে সংক্ষেপে লিখুন');
    expect(html).not.toMatch(/<div class="lbl">[০-৯]+\. সমস্যাটি/);
    // Choices of a yes/no follow its question on the same line.
    expect(html).toMatch(/<div class="q yn"><div class="lbl">[০-৯]+\. শিক্ষার্থীর কি ADHD/);
  });

  it('prints a write-in as its own question when its choice is gone', () => {
    const renamed = structuredClone(snapshot);
    const heard = renamed.sections.flatMap((s) => s.fields).find((f) => f.key === 'heard_from')!;
    heard.options = heard.options.filter((o) => o.value !== 'other');
    const paper = offlineFormHtml({ ...data, snapshot: renamed });
    expect(paper).not.toContain('অন্যান্য: <i class="line"');
    expect(paper).toContain('কোথায় জেনেছেন লিখুন');
  });

  it("prints a class's requirements beside it", () => {
    const withRules = structuredClone(snapshot);
    const classField = withRules.sections.flatMap((s) => s.fields).find((f) => f.role === 'classApplied')!;
    classField.options.at(-1)!.requires = [
      { field: 'student_gender', values: ['female'], message: { bengali: 'শুধু মেয়েদের জন্য' } },
      { field: 'arabic_level', values: ['knows_nahw_sarf'], message: { bengali: 'নাহু-সরফ জানা আবশ্যক' } },
    ];
    expect(offlineFormHtml({ ...data, snapshot: withRules })).toMatch(/<span class="hint">\(বয়স [০-৯–]+ বছর; শুধু মেয়েদের জন্য; নাহু-সরফ জানা আবশ্যক\)<\/span>/);
  });

  it('lists every route with its stops and charge, and asks for the area of a guardian off the routes', () => {
    for (const r of snapshot.transport!.routes) expect(html).toContain(r.name.bengali);
    expect(html).toContain('৳৫,০০০ / মাস');
    expect(html).toContain('কোনো রুটে না থাকলে');
    expect(html).toContain('পরিবহন সুবিধা:</b>');
  });

  it('has the three consents, both signatures, the office checks and the ID box', () => {
    expect(html.match(/class="consent/g)).toHaveLength(3);
    expect(html).toContain('এই ফর্মে প্রদত্ত');
    expect(html).toContain('মাতার স্বাক্ষর ও তারিখ');
    expect(html).toContain('ফটোকপি: সর্বশেষ ফলাফল কার্ড');
    expect(html).toContain('(যেমন KG-P01)');
    expect(html).not.toContain('মূল্যায়ন');
  });

  it("gives the guardian's copy the receipt and the WhatsApp QR", () => {
    const copy = guardianCopyHtml(data);
    expect(copy).toContain('আবেদন আইডি (অফিস পূরণ করবে)');
    expect(copy).toContain('<svg id="qr"></svg>');
    expect(guardianCopyHtml({ ...data, whatsappQrSvg: null })).not.toContain('হোয়াটসঅ্যাপ গ্রুপে যোগ দিন');
  });

  it("tells the guardian what to bring on assessment day, with the assessment fee in cash", () => {
    const copy = guardianCopyHtml(data);
    expect(copy).toContain('অ্যাসেসমেন্টের দিন সঙ্গে আনবেন');
    expect(copy).toContain('এই পৃষ্ঠাটি (রসিদ)');
    expect(copy).toContain('অ্যাসেসমেন্ট ফি <b>৳৫০০</b> (ক্যাশ), অফিসে জমা দিন');
    expect(copy).toContain('সর্বশেষ ফলাফল কার্ডের মূল কপি (প্রযোজ্য হলে)');
    expect(copy).toContain('ফর্মের সঙ্গে যে কাগজ জমা দিতে পারেননি');
    expect(copy).toContain('ক্যাশে গৃহীত');
    expect(copy).not.toContain('নগদ');
  });

  it("lists every office number with its label on the guardian's copy", () => {
    const phones = [
      { label: 'সিনিয়র এডমিন', number: '+880 1302-332244' },
      { label: 'এডমিন সেকশন', number: '+880 1301 226644' },
      { label: 'একাউন্টস সেকশন', number: '+880 1304 226644' },
    ];
    const copy = guardianCopyHtml({ ...data, school: { ...data.school, phones } });
    for (const p of phones) expect(copy).toContain(`<span class="small muted">${p.label}</span><b>${p.number}</b>`);
    expect(copy).toContain('madrasatulquranbd.com');
    // Without the list, the single number is shown.
    expect(guardianCopyHtml(data)).toContain('<b>01301226644</b>');
  });

  it('names the pages to hand in, and numbers page 1 printed on its own against the whole form', () => {
    expect(html).toContain('পূরণ করা পৃষ্ঠা ১ থেকে ৪');
    expect(html).toContain('আচরণবিধির পৃষ্ঠা (৫) আপনার কাছে রাখুন');
    const longer = offlineFormHtml({ ...data, formPages: 5 });
    expect(longer).toContain('পূরণ করা পৃষ্ঠা ১ থেকে ৫');
    expect(longer).toContain('আচরণবিধি পৃষ্ঠা ৬-এ');
    expect(offlineFooterTemplate('2027', '', 5)).toContain('/ 5</span>');
    expect(offlineFooterTemplate('2027', '')).toContain('class="totalPages"');
  });
});
