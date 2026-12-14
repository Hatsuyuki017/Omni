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
