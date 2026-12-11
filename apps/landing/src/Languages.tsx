const PHRASES = [
  ['Where to?', 'English'],
  ['ወዴት ነው የሚሄዱት?', 'Amharic'],
  ['¿A dónde vas?', 'Spanish'],
  ['Unaenda wapi?', 'Swahili'],
  ['Où allez-vous ?', 'French'],
  ['إلى أين؟', 'Arabic'],
  ['आप कहाँ जा रहे हैं?', 'Hindi'],
  ['Para onde vai?', 'Portuguese'],
  ['你要去哪里？', 'Chinese'],
  ['Wohin?', 'German'],
  ['どこへ行きますか？', 'Japanese'],
  ['Nereye gidiyorsunuz?', 'Turkish'],
  ['Куда вы едете?', 'Russian'],
  ['어디로 가세요?', 'Korean'],
];

export function Languages() {
  const row = (hidden: boolean) => (
    <ul className="lang-row" aria-hidden={hidden || undefined}>
      {PHRASES.map(([p, l]) => (
        <li key={l}>
          <span lang={undefined}>{p}</span>
          <small>{l}</small>
        </li>
      ))}
    </ul>
  );
  return (
    <section className="lang-strip" aria-label="The same question in many languages. The platform lists 56 languages.">
      <div className="lang-track">
        {row(false)}
        {row(true)}
      </div>
    </section>
  );
}
