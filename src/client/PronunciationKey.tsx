import { Md } from "./ui";

// Mirrors PRONUNCIATION_GUIDE in shared/lesson.ts, which tells Claude how to write the transcriptions.
const KEY = `| Польською | Звучить | Приклад |
| --- | --- | --- |
| ą | носове **он**, перед b, p — **ом** | *pociąg* [почьонґ] |
| ę | носове **ен**, перед b, p — **ем**, у кінці слова — **е** | *ręka* [ренка], *idę* [іде] |
| ó | **у** | *góra* [ґура] |
| ł | **ў**, як «в» у слові «був» | *mały* [маўи] |
| ś, si | **шь**, дуже м'яке | *środa* [шьрода] |
| ć, ci | **чь**, дуже м'яке | *ciocia* [чьочьа] |
| ź, zi | **жь**, дуже м'яке | *źle* [жьле] |
| ż, rz | **ж**, після p, t, k, ch — **ш** | *rzeka* [жека], *przepraszam* [пшепрашам] |
| sz, cz | **ш**, **ч**, тверді | *szkoła* [шкоўа], *czas* [час] |
| dz, dź, dzi | **дз**, а з м'якістю — **джь** | *bardzo* [бардзо], *dziękuję* [джьенкує] |

Наголос майже завжди падає на передостанній склад. Дзвінкий приголосний у кінці слова звучить глухо: *pociąg* вимовляють майже як [почьонк].`;

export const PronunciationKey = () => (
  <details className="sounds">
    <summary>Як читати польські звуки</summary>
    <Md text={KEY} />
  </details>
);
