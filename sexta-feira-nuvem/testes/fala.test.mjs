import assert from 'node:assert/strict';
import test from 'node:test';
import { CortadorDeFrases, extrairChamado, limparParaFala } from '../painel/fala.mjs';

const falar = (texto, tamanho = 3) => {
  const cortador = new CortadorDeFrases();
  const frases = [];
  for (let i = 0; i < texto.length; i += tamanho)
    frases.push(...cortador.receber(texto.slice(i, i + tamanho)));
  return [...frases, ...cortador.terminar()];
};

test('fala cada frase assim que ela termina, sem esperar o resto', () => {
  const c = new CortadorDeFrases();
  assert.deepEqual(c.receber('Pronto, Sr. Stark. O arquivo'), ['Pronto, Sr. Stark.']);
  assert.deepEqual(c.receber(' foi criado! '), ['O arquivo foi criado!']);
  assert.deepEqual(c.terminar(), []);
});

test('não corta em abreviações, números e versões', () => {
  assert.deepEqual(falar('A versão 3.12 custa R$ 1.500,00. Fale com o Dr. Banner.'), [
    'A versão 3.12 custa R$ 1.500,00.',
    'Fale com o Dr. Banner.',
  ]);
});

test('código, links e marcação não são lidos em voz alta', () => {
  for (const tamanho of [1, 2, 7, 500])
    assert.deepEqual(
      falar(
        'Veja **isto**:\n```python\nprint("oi. tudo bem? ")\n```\n- Leia a [documentação](https://a.b/c). Fim',
        tamanho,
      ),
      ['Veja isto :', 'O código está na tela.', 'Leia a documentação.', 'Fim'],
      `pedaços de ${tamanho}`,
    );
  assert.equal(limparParaFala('Fonte: https://exemplo.com/x 🚀'), 'Fonte: link na tela');
});

test('só responde quando é chamada pelo nome', () => {
  assert.equal(extrairChamado('Sexta-feira, que horas são?'), 'que horas são?');
  assert.equal(extrairChamado('ei sexta feira abre o projeto'), 'abre o projeto');
  assert.equal(extrairChamado('Sexta-Feira.'), '');
  assert.equal(extrairChamado('vamos marcar na quinta'), null);
  assert.equal(extrairChamado('as sextas-feiras são boas'), null);
});
