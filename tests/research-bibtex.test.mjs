import test from 'node:test';
import assert from 'node:assert/strict';
import { parseBibtex, entryToPaper, toBibtex, findDuplicates, normalizeDoi, normalizeArxiv, delatex, shortCite }
  from '../public/research/bibtex.js';

const SAMPLE = String.raw`
@string{nips = "Advances in Neural Information Processing Systems"}
@comment{ignored {nested} text}
@inproceedings{vaswani2017,
  title = {Attention Is {All} You Need},
  author = {Vaswani, Ashish and Shazeer, Noam and Parmar, Niki},
  booktitle = nips # " 30",
  year = 2017,
  eprint = {1706.03762}, archivePrefix = {arXiv},
  keywords = {transformers; attention},
}
@article{lecun2015,
  title = "Deep learning",
  author = {LeCun, Yann and Bengio, Yoshua and Hinton, Geoffrey},
  journal = {Nature}, volume = {521}, number = {7553}, pages = {436--444},
  year = {2015}, doi = {https://doi.org/10.1038/NATURE14539}, month = may
}
@article{broken, title = {Unclosed
`;

test('parses strings, concatenation, comments and LaTeX accents', () => {
  const { entries, errors } = parseBibtex(SAMPLE);
  assert.equal(entries.length, 2);
  assert.equal(errors.length, 1);
  const [a, b] = entries.map(entryToPaper);
  assert.equal(a.title, 'Attention Is All You Need');
  assert.deepEqual(a.body.authors, ['Ashish Vaswani', 'Noam Shazeer', 'Niki Parmar']);
  assert.equal(a.body.venue, 'Advances in Neural Information Processing Systems 30');
  assert.equal(a.body.arxiv, '1706.03762');
  assert.deepEqual(a.body.tags, ['transformers', 'attention']);
  assert.equal(b.body.doi, '10.1038/nature14539');
  assert.equal(b.body.pages, '436–444');
  assert.equal(b.body.bibtex.fields.month, 'May');
  assert.equal(delatex('Schr{\\"o}dinger and Erd\\H{o}s'), 'Schrödinger and Erd\\Hos');
  assert.equal(shortCite({ title: 'x', body: a.body }), 'Vaswani et al., 2017');
});

test('round-trips through export', () => {
  const papers = parseBibtex(SAMPLE).entries.map((e, i) => ({ id: 'p' + i, ...entryToPaper(e) }));
  const text = toBibtex(papers);
  const again = parseBibtex(text).entries.map(entryToPaper);
  assert.equal(again.length, 2);
  for (const [x, y] of again.map((e, i) => [e, papers[i]])) {
    assert.equal(x.title, y.title);
    assert.deepEqual(x.body.authors, y.body.authors);
    assert.equal(x.body.year, y.body.year);
    assert.equal(x.body.doi, y.body.doi);
  }
  assert.match(text, /@inproceedings\{vaswani2017,/);
  assert.match(toBibtex([{ title: 'Ünïcode & 50% off', body: { authors: ['Jane Doe'], year: 2020 } }]), /@misc\{doe2020unicode,[\s\S]*50\\% off/);
});

test('detects duplicates by DOI, arXiv ID and near-identical titles', () => {
  const library = [
    { id: 'a', title: 'Deep Learning', body: { doi: '10.1038/nature14539', year: 2015 } },
    { id: 'b', title: 'Attention is all you need', body: { arxiv: '1706.03762', year: 2017 } },
    { id: 'c', title: 'A Survey of Krill Acoustic Target Strength Models', body: { year: 2019 } }
  ];
  assert.deepEqual(findDuplicates({ title: 'other', doi: 'doi:10.1038/NATURE14539' }, library), [{ id: 'a', reason: 'doi' }]);
  assert.deepEqual(findDuplicates({ title: 'x', arxiv: 'https://arxiv.org/abs/1706.03762v7' }, library), [{ id: 'b', reason: 'arxiv' }]);
  assert.deepEqual(findDuplicates({ title: 'A survey of krill acoustic target-strength models.', year: 2019 }, library), [{ id: 'c', reason: 'title' }]);
  assert.deepEqual(findDuplicates({ title: 'A survey of krill acoustic target strength models', year: 2005 }, library), []);
  assert.equal(normalizeDoi('https://doi.org/10.1000%2Fabc.'), '10.1000/abc');
  assert.equal(normalizeArxiv('arXiv:2101.00001v2'), '2101.00001');
});

// ---------- P0-3: identifier-aware duplicate classification ----------
import * as bib from '../public/research/bibtex.js';

const LONG = 'Acoustic Backscatter of Antarctic Krill Swarms Measured at Multiple Frequencies';
const TWO_DOIS = String.raw`
@article{smith2024, title = {${LONG}}, author = {Smith, Jane and Brown, Ann}, journal = {J. Acoust.}, year = 2024, doi = {10.5555/first}}
@article{zhang2024, title = {${LONG}}, author = {Zhang, Wei and Li, Na}, journal = {Polar Biol.}, year = 2024, doi = {10.5555/second}}
`;

test('same long title and year but different DOIs are distinct papers', () => {
  const [a, b] = parseBibtex(TWO_DOIS).entries.map(entryToPaper);
  const library = [{ id: 'p1', ...a }];
  assert.deepEqual(findDuplicates({ title: b.title, doi: b.body.doi, year: b.body.year }, library), []);
  assert.deepEqual(bib.matchDuplicates({ title: b.title, ...b.body }, library), []);
  const plan = bib.planImport(parseBibtex(TWO_DOIS).entries, []);
  assert.equal(plan.length, 2);
  assert.ok(plan.every(p => p.matches.length === 0), 'no entry of the file is treated as a duplicate');
});

test('classifies certain, possible and distinct duplicates by identifier', () => {
  const lib = [
    { id: 'doi', title: LONG, body: { doi: '10.5555/First', year: 2024, authors: ['Jane Smith'] } },
    { id: 'ax', title: 'Attention is all you need', body: { arxiv: '1706.03762v5', year: 2017 } },
    { id: 'pub', title: 'Sparse Echo Models for Swarm Density Estimation', body: { doi: '10.5555/pub', year: 2021 } },
    { id: 'bare', title: 'An Unidentified Report on Krill Target Strength', body: { year: 2019, authors: ['A. Author'] } }
  ];
  const m = c => bib.matchDuplicates(c, lib).map(x => [x.id, x.level, x.reason]);
  // Same normalized DOI: certain, even when the title was edited.
  assert.deepEqual(m({ title: 'Edited title', doi: 'https://doi.org/10.5555/FIRST' }), [['doi', 'certain', 'doi']]);
  // Same arXiv ID ignoring the version suffix: certain.
  assert.deepEqual(m({ title: 'x', arxiv: 'arXiv:1706.03762v7' }), [['ax', 'certain', 'arxiv']]);
  assert.deepEqual(m({ title: 'x', doi: '10.48550/arXiv.1706.03762' }), [['ax', 'certain', 'arxiv']]);
  // Different valid arXiv IDs or DOIs: never a duplicate, whatever the title says.
  assert.deepEqual(m({ title: 'Attention is all you need', arxiv: '1706.99999', year: 2017 }), []);
  assert.deepEqual(m({ title: LONG, doi: '10.5555/other', year: 2024 }), []);
  // Preprint (arXiv only) against the published version (DOI only): possible, linked by title.
  assert.deepEqual(m({ title: 'Sparse echo models for swarm density estimation', arxiv: '2007.01234', year: 2020 }),
    [['pub', 'possible', 'preprint']]);
  // Title, author and year only: possible, never certain.
  const hit = bib.matchDuplicates({ title: 'An unidentified report on krill target-strength', year: 2019, authors: ['B. Other'] }, lib);
  assert.deepEqual(hit.map(x => [x.id, x.level, x.reason]), [['bare', 'possible', 'title']]);
  assert.ok(hit[0].differences.includes('authors'));
  assert.equal(bib.isSameWork({ doi: '10.1/a' }, { doi: '10.1/b' }), false);
});

test('planImport also compares entries of the same file and merge only fills blanks', () => {
  const src = String.raw`
@article{a, title = {${LONG}}, author = {Smith, Jane}, year = 2024, doi = {10.5555/first}}
@article{b, title = {${LONG} (corrected)}, author = {Smith, Jane}, year = 2024, doi = {10.5555/FIRST}, abstract = {Filled}}
@article{c, title = {${LONG}}, author = {Wu, Kai}, year = 2024}
`;
  const plan = bib.planImport(parseBibtex(src).entries, [{ id: 'old', title: 'Unrelated', body: { doi: '10.9999/x' } }]);
  assert.deepEqual(plan[0].matches, []);
  assert.deepEqual(plan[1].matches.map(x => [x.id, x.level]), [['new:0', 'certain']]);
  assert.deepEqual(plan[2].matches.map(x => [x.id, x.level]), [['new:0', 'possible']]);
  const merged = bib.mergeMetadata({ doi: '10.5555/first', abstract: '', tags: ['a'], primary: 'att-1', status: 'read' },
    { doi: '10.5555/first', abstract: 'Filled', tags: ['b', 'a'], status: 'unread', venue: 'V' });
  assert.deepEqual(merged, { doi: '10.5555/first', abstract: 'Filled', tags: ['a', 'b'], primary: 'att-1', status: 'read', venue: 'V' });
});

test('round 2 P1-06: identifierConflict guards every merge', async () => {
  const { identifierConflict } = await import('../public/research/bibtex.js');
  assert.equal(identifierConflict({ title: 'X' }, { title: 'X', doi: '10.5555/second' }), null);
  assert.equal(identifierConflict({ doi: '10.5555/second' }, { doi: 'https://doi.org/10.5555/SECOND' }), null);
  assert.equal(identifierConflict({ doi: '10.5555/second' }, { doi: '10.5555/third' }), 'doi');
  assert.equal(identifierConflict({ arxiv: '1706.03762' }, { arxiv: '1706.03763' }), 'arxiv');
  assert.equal(identifierConflict({ arxiv: '1706.03762v2' }, { arxiv: 'arXiv:1706.03762' }), null);
});
