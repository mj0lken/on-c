import { describe, expect, it } from 'vitest';
import { autoSpaceExpression, buildAnswerInsertText } from './autoSpace';

describe('autoSpaceExpression', () => {
  it('inserts a space between a number and attached currency codes', () => {
    expect(autoSpaceExpression('25EU', '25EUR', 5, 'SEK')).toEqual({
      text: '25 EUR',
      caret: 6,
      changed: true,
    });
    expect(autoSpaceExpression('', '25EUR to sek', 12, 'SEK')).toEqual({
      text: '25 EUR to sek',
      caret: 13,
      changed: true,
    });
    expect(autoSpaceExpression('30se', '30sek', 5, 'USD')).toEqual({
      text: '30 sek',
      caret: 6,
      changed: true,
    });
    expect(autoSpaceExpression('500k', '500kr', 5, 'SEK')).toEqual({
      text: '500 kr',
      caret: 6,
      changed: true,
    });
    expect(autoSpaceExpression('Flight: 420EU', 'Flight: 420EUR', 14, 'SEK')).toEqual({
      text: 'Flight: 420 EUR',
      caret: 15,
      changed: true,
    });
    expect(autoSpaceExpression('0.5bt', '0.5btc', 6, 'USD')).toEqual({
      text: '0.5 btc',
      caret: 7,
      changed: true,
    });
  });

  it('inserts a space between a number and attached units without jumping mid-word', () => {
    // 2+ char units space immediately
    expect(autoSpaceExpression('20c', '20cm', 4)).toEqual({
      text: '20 cm',
      caret: 5,
      changed: true,
    });
    expect(autoSpaceExpression('2.5G', '2.5GB', 5)).toEqual({
      text: '2.5 GB',
      caret: 6,
      changed: true,
    });
    expect(autoSpaceExpression('', '10m² in sqft', 12)).toEqual({
      text: '10 m² in sqft',
      caret: 13,
      changed: true,
    });
    expect(autoSpaceExpression('', '100km/h in mph', 14)).toEqual({
      text: '100 km/h in mph',
      caret: 15,
      changed: true,
    });

    // 1-letter units wait until terminated so typing `25sek` or `25cm` never jumps prematurely
    expect(autoSpaceExpression('25', '25s', 3)).toEqual({
      text: '25s',
      caret: 3,
      changed: false,
    });
    expect(autoSpaceExpression('25', '25m', 3)).toEqual({
      text: '25m',
      caret: 3,
      changed: false,
    });
    expect(autoSpaceExpression('25m', '25m ', 4)).toEqual({
      text: '25 m ',
      caret: 5,
      changed: true,
    });
    expect(autoSpaceExpression('5g', '5g+', 3)).toEqual({
      text: '5 g+',
      caret: 4,
      changed: true,
    });
  });

  it('preserves magnitudes (k, M), base literals, scientific notation, variables, comments, and deletions', () => {
    expect(autoSpaceExpression('5', '5k', 2).changed).toBe(false);
    expect(autoSpaceExpression('5k', '5k ', 3).changed).toBe(false);
    expect(autoSpaceExpression('2.5', '2.5M', 4).changed).toBe(false);
    expect(autoSpaceExpression('2.5M', '2.5M ', 5).changed).toBe(false);
    expect(autoSpaceExpression('0', '0b', 2).changed).toBe(false);
    expect(autoSpaceExpression('0b10', '0b1010', 6).changed).toBe(false);
    expect(autoSpaceExpression('0xF', '0xFF', 4).changed).toBe(false);
    expect(autoSpaceExpression('1e', '1e5', 3).changed).toBe(false);
    expect(autoSpaceExpression('ans', 'ans1', 4).changed).toBe(false);
    expect(autoSpaceExpression('# 25EU', '# 25EUR', 7).changed).toBe(false);
    expect(autoSpaceExpression('// 25EU', '// 25EUR', 8).changed).toBe(false);
    expect(autoSpaceExpression('10 // 25EU', '10 // 25EUR', 11).changed).toBe(false);

    // Deletion must never re-insert a space
    expect(autoSpaceExpression('25 EUR', '25EUR', 2)).toEqual({
      text: '25EUR',
      caret: 2,
      changed: false,
    });
  });

  it('keeps caret before inserted space when editing digits in front of an existing currency', () => {
    expect(autoSpaceExpression('2EUR', '25EUR', 2)).toEqual({
      text: '25 EUR',
      caret: 2,
      changed: true,
    });
  });
});

describe('buildAnswerInsertText', () => {
  const vars = new Set(['tax', 'ans1', 'ans2']);

  it('auto-inserts + when clicking an answer right after another operand', () => {
    expect('ans1' + buildAnswerInsertText('ans1', '', 'ans2', vars, 'SEK')).toBe('ans1 + ans2');
    expect('ans1 ' + buildAnswerInsertText('ans1 ', '', 'ans2', vars, 'SEK')).toBe('ans1 + ans2');
    expect('100' + buildAnswerInsertText('100', '', 'ans1', vars, 'SEK')).toBe('100 + ans1');
    expect('200 eur' + buildAnswerInsertText('200 eur', '', 'ans2', vars, 'SEK')).toBe(
      '200 eur + ans2'
    );
    expect('(10 + 5)' + buildAnswerInsertText('(10 + 5)', '', 'ans2', vars, 'SEK')).toBe(
      '(10 + 5) + ans2'
    );
    expect('tax' + buildAnswerInsertText('tax', '', 'ans1', vars, 'SEK')).toBe('tax + ans1');
  });

  it('inserts bare reference after operators, keywords, labels, prose, headings, and comments', () => {
    expect('' + buildAnswerInsertText('', '', 'ans1', vars, 'SEK')).toBe('ans1');
    expect('ans1 * ' + buildAnswerInsertText('ans1 * ', '', 'ans2', vars, 'SEK')).toBe(
      'ans1 * ans2'
    );
    expect('ans1 - ' + buildAnswerInsertText('ans1 - ', '', 'ans2', vars, 'SEK')).toBe(
      'ans1 - ans2'
    );
    expect('(' + buildAnswerInsertText('(', '', 'ans1', vars, 'SEK')).toBe('(ans1');
    expect('10% of ' + buildAnswerInsertText('10% of ', '', 'ans1', vars, 'SEK')).toBe(
      '10% of ans1'
    );
    expect('sqrt ' + buildAnswerInsertText('sqrt ', '', 'ans1', vars, 'SEK')).toBe('sqrt ans1');
    expect('Flight: ' + buildAnswerInsertText('Flight: ', '', 'ans1', vars, 'SEK')).toBe(
      'Flight: ans1'
    );
    expect('har ' + buildAnswerInsertText('har ', '', 'ans1', vars, 'SEK')).toBe('har ans1');
    expect('# Note ' + buildAnswerInsertText('# Note ', '', 'ans1', vars, 'SEK')).toBe(
      '# Note ans1'
    );
    expect('10 // ' + buildAnswerInsertText('10 // ', '', 'ans1', vars, 'SEK')).toBe('10 // ans1');
  });
});
