# Карта источников HR

Проверка: 11 декабря 2026 года, часовой пояс — Киев. Эта карта описывает существующую привязку HR отдела 2, которую использует отдельный дизайн HR отдела 3. Основа количественных данных — локальный снимок после чтения в 22:31; состояние сервера и новые изменения Google Sheets могут отличаться. Google Sheets не изменялись.

## Откуда появились ссылки

В группе «Оцифровка HR» Марьяна прислала [папку «Сводные по вакансиям»](https://drive.google.com/drive/folders/1mcb5miaVVzoWwewP6GkbLre_UW62ESAb). При повторном чтении папки подтверждены **21 таблица и один ярлык**, ведущий к таблице технологов-конструкторов. Поэтому не каждое название из интерфейса должно находиться отдельным сообщением в Telegram.

В частности, **«Sketchup дизайнеры», «Конструктор (Mozaik)» и «Кошторисники» находятся внутри этой папки**. Они не были придуманы и не взяты из постороннего поиска. Таблица «Все вакансии» — соседний файл той же папки, а не доказанный источник ссылок на эти три книги.

Прямые ссылки на остальные десять таблиц подбора повторно проверены в сообщениях группы «Оцифровка HR» за 7 декабря. Для Employees Wall Panels исходное сообщение со ссылкой не подтверждено; её прочтение и использование Main подтверждены. [Vacations - Report](https://docs.google.com/spreadsheets/d/19DcFRUL3GAUknYj_FCtsgwopn1VTPTfBuaXcLarOydU/edit) также непосредственно прислана пользователем в текущем обсуждении.

## Какие страницы используют данные

| Страница | Источник | Что действительно отображается |
|---|---|---|
| Обзор | [Employees Wall Panels](https://docs.google.com/spreadsheets/d/1A3kr57Wfa8i2RMdPa9d__BFpUOVoB83vOsoKhBdyVHI/edit#gid=0), [Vacations - Report](https://docs.google.com/spreadsheets/d/19DcFRUL3GAUknYj_FCtsgwopn1VTPTfBuaXcLarOydU/edit#gid=1543304444), распознанные листы подбора | Сотрудники по отделам, записи отсутствий, количества строк подбора. Реестр источников содержит все 34 книги, но каждая книга не обязательно даёт отдельную карточку обзора. |
| Подбор | 32 книги подбора из списка ниже | 9 413 строк из 28 книг. Это записи источников; повторы, тестовые записи и неоднородные статусы не превращены в подтверждённую ATS-воронку. |
| Сотрудники | [Employees Wall Panels → Main](https://docs.google.com/spreadsheets/d/1A3kr57Wfa8i2RMdPa9d__BFpUOVoB83vOsoKhBdyVHI/edit#gid=0) | 123 записи реестра, в том числе 47 Active и 6 Paused. Это не 123 действующих сотрудника. |
| Отпуска и отсутствие | [Vacations - Report → 2026](https://docs.google.com/spreadsheets/d/19DcFRUL3GAUknYj_FCtsgwopn1VTPTfBuaXcLarOydU/edit#gid=1543304444) | 33 исходные записи, даты, тип, комментарий, исходное число дней. |
| Документы | [Employees Wall Panels → Main](https://docs.google.com/spreadsheets/d/1A3kr57Wfa8i2RMdPa9d__BFpUOVoB83vOsoKhBdyVHI/edit#gid=0) | 106 ссылок из колонки M. Содержимое файлов по ссылкам не скачивалось и не проверялось. |
| Адаптация | Нет отдельного подтверждённого источника | Операционных данных и выполненных задач пока нет. |
| Начисления | Нет отдельного подтверждённого источника | Зарплаты, выплаты и бонусы пока не подключены. Условия вакансии не считаются начисленной зарплатой. |
| Аналитика | Проекции сотрудников, отпусков, подбора и документов | Четыре количества записей. Time-to-hire, стоимость найма и конверсии не рассчитываются. |
| Настройки | Все 34 книги и 148 вкладок | Реестр ссылок, листов, количества непустых строк и состояния чтения. Наличие листа здесь не означает, что все его строки показаны как кандидаты. |

## Полнота и ограничения

- В raw-снимке есть **34 книги и 148 вкладок**, у всех вкладок установлен признак полного чтения. Это подтверждает покрытие чтением, а не полноту преобразования в рабочие списки.
- Из 32 книг подбора строки дают 28. «Все вакансии» сохранена, но её строки не преобразованы в вакансии; «Копия Кандидати» исключена как архив; «Конструктор (Mozaik)» и «Директор по реализации» не дали распознанных строк.
- **24 вкладки с данными не распознаны**, включая 6 вкладок архивной копии. Они остаются в снимке. **677 распознанных архивных записей** исключены из рабочего списка.
- Среди 9 413 строк подбора есть **10 тестовых Meta-заявок**. Количество строк нельзя представлять как число настоящих уникальных кандидатов.
- Другие листы Employees Wall Panels — OUT OF SERVICE, Vacation, Miami, Accounting for weekends, Копія аркуша 2026 — прочитаны, но не объединены с Main и не добавлены в отпуска. Helper из Vacations - Report также не является списком заявок.
- Поля согласования отпуска отсутствуют: нельзя считать заявку одобренной по её типу. Балансы, оплачиваемость, перенос остатков и праздничные дни не вычисляются.
- Поля кандидатов берутся только из распознанных шапок. Дополнительные ответы доступны в карточке, до 50 полей, до 2 000 знаков в одном значении; технические рекламные ID исключены.
- 18 книг успешно читались через публичный Google XLSX export. У 16 книг export вернул 401: показана ранее прочитанная копия. Доступ через подключённый Google-аккаунт не означает, что сервер может обновлять закрытую книгу без своих read-only credentials.
- Включённый worker пытается читать источники каждые 5 минут. Кнопка обновления страницы перечитывает серверный снимок. Это не двусторонняя синхронизация и не запись в Google Sheets.

## Американский звонильщик для инвесторов

В реестре есть [Candidates → Candidats](https://docs.google.com/spreadsheets/d/1NhWpOARuT_RGkKC_D9vLCC_LsyyIlxsSNyUUuzGr0_8/edit#gid=1494508039): **113 строк**, страница «Подбор». Марьяна прямо ответила на эту ссылку 7 декабря в 22:08: «это американский звонильщик для прозвона инвесторов». В заметках таблицы упомянуты холодные B2B-звонки, appointment setting и презентация компании инвесторам. Сама книга называется «Candidates», а лист — «Candidats»; это подбор человека для звонков, а не подключённая телефония и не база инвесторов. Подпись проверена непосредственно в группе.

## Все 34 книги

«Export» ниже означает успешное чтение в проверенном локальном снимке; «копия» — последнее успешное чтение сохранено после ошибки обновления.

| № | Книга | Листов | Строк подбора | Обновление | Происхождение |
|---|---|---:|---:|---|---|
| 1 | [ПМ](https://docs.google.com/spreadsheets/d/1rxoOL44FEcMvhM3RCitYRTyZVoMQErSGdtcUGdXRXck/edit) | 2 | 12 | Копия | Внутри папки Марьяны |
| 2 | [Сборщики мебели](https://docs.google.com/spreadsheets/d/10JTmeHP4ul0tGu6d1NqmyGAIFcCDxh1d3q-0ziotrgE/edit) | 1 | 12 | Export | Внутри папки Марьяны |
| 3 | [Закупщики](https://docs.google.com/spreadsheets/d/1wkuPQmGu1ktl4ZRon3kkavqdpN8u3OyTZATzAfrIb1g/edit) | 2 | 72 | Копия | Внутри папки Марьяны |
| 4 | [ПМ ассистент](https://docs.google.com/spreadsheets/d/1voiR1l9IQwZepcavTJpjwcrqlQ0Ll2ccbOICxBpgC5o/edit) | 1 | 48 | Копия | Внутри папки Марьяны |
| 5 | [Бухгалтер](https://docs.google.com/spreadsheets/d/1E7de8CzERYiQI8SgK4C2aIUfOK_O5eY8yIuG8TyuUZY/edit) | 2 | 53 | Копия | Внутри папки Марьяны |
| 6 | [Sales manager сводная](https://docs.google.com/spreadsheets/d/1XFSTcw1mH5hSEZHmucCo6rwdAuItqRcw7wxEXYo7DdU/edit) | 7 | 573 | Export | Внутри папки Марьяны |
| 7 | [Все вакансии](https://docs.google.com/spreadsheets/d/1i8CTTwTJp4b_Rgf_gprMfOGDHEpYTi-5xYhP9CSAsCY/edit) | 5 | 0 | Export | Внутри папки Марьяны |
| 8 | [Business Development Manager](https://docs.google.com/spreadsheets/d/1wgp6NuzNFVRd7xJiLgOTBKI77wfvDCHD5VPIdoANAQI/edit) | 1 | 3 | Копия | Внутри папки Марьяны |
| 9 | [Ассистенты - кандидаты](https://docs.google.com/spreadsheets/d/1aC4W_9rY5K9KEfYKziU_-RoMlqiDJfa_nv7MYVcUUkM/edit) | 4 | 257 | Копия | Внутри папки Марьяны |
| 10 | [СОО операційний директор](https://docs.google.com/spreadsheets/d/1_H39ZvMMm08vgfRFQ-Fs2OJisiYsEYKs0goFE8IDPXI/edit) | 2 | 575 | Export | Внутри папки Марьяны |
| 11 | [AI Business Automation Specialist](https://docs.google.com/spreadsheets/d/1WeekeJKt0Rg5z1XM-pSb3kEIjRgVJPdURaPiN5Vmly0/edit) | 1 | 3 | Копия | Внутри папки Марьяны |
| 12 | [Кошторисники](https://docs.google.com/spreadsheets/d/1d7gUXz1Tma8GSgUNIz7NOF4r6NqNB8VtdHkxx8_mN0Y/edit) | 1 | 55 | Копия | Внутри папки Марьяны |
| 13 | [Финансовый директор](https://docs.google.com/spreadsheets/d/1ajHdopHIYAAgsODI4rlKX-RRXBSLf2koKiq2TBa0f5c/edit) | 2 | 149 | Копия | Внутри папки Марьяны |
| 14 | [Конструктор (Mozaik)](https://docs.google.com/spreadsheets/d/18IzVKt0a-sVAz69fa71e9Aur2z9QFKiG3PGiHMc86jA/edit) | 1 | 0 | Копия | Внутри папки Марьяны |
| 15 | [Sketchup дизайнеры](https://docs.google.com/spreadsheets/d/1CD2ztNo1yelYG5TJstgoleg3snb-fD0IkC8JQ5TSaxM/edit) | 1 | 42 | Копия | Внутри папки Марьяны |
| 16 | [Копия Кандидати](https://docs.google.com/spreadsheets/d/17-iHUQprSRAwjfLAb449EOUV4LBJSpunrykdDcgi3Bo/edit) | 33 | 0 | Export | Внутри папки Марьяны |
| 17 | [Директор по реализации](https://docs.google.com/spreadsheets/d/1Z2XQp9WZpyVGvW9_48tP9wG3KPVRlJL7QsOFDbau-q0/edit) | 2 | 0 | Копия | Внутри папки Марьяны |
| 18 | [Главный конструктор технолог](https://docs.google.com/spreadsheets/d/1M9xrRyUH1BP9NyZJASeUj6iAt8juo-mXK_uonPCRRLc/edit) | 2 | 81 | Копия | Внутри папки Марьяны |
| 19 | [Head of sales](https://docs.google.com/spreadsheets/d/1xxX-Kp77Km9iWH4M1pHpSy-YXeEoEuohZLYM5aYz-K0/edit) | 1 | 273 | Копия | Внутри папки Марьяны |
| 20 | [ССО Коммерческий директор](https://docs.google.com/spreadsheets/d/1tcWgMpiMckNmgZM9FpuKSbdIiNV78L_89BCEbex2bds/edit) | 1 | 54 | Копия | Внутри папки Марьяны |
| 21 | [Клиент менеджер](https://docs.google.com/spreadsheets/d/11L4q8krQNFEscj0T2IqHMpZTxiCVucYgxM1qfiY5C2I/edit) | 1 | 29 | Копия | Внутри папки Марьяны |
| 22 | [Sales_Manager_WP](https://docs.google.com/spreadsheets/d/1hjWTCozDHu_LyJNEsxwJqc8QCTD7dRl1Ta6DrxZv3ck/edit) | 1 | 28 | Export | Прямая ссылка в группе |
| 23 | [Маркетолог](https://docs.google.com/spreadsheets/d/1fSccL0JWEFYVGDIC9x-q0PffZ4p8dFU92f7dweE6QNA/edit) | 1 | 364 | Export | Прямая ссылка в группе |
| 24 | [Candidates local sales](https://docs.google.com/spreadsheets/d/115-sruodjOin1hqFO0-EGecKndSz3XcP_XcuClLhZJQ/edit) | 15 | 623 | Export | Прямая ссылка в группе |
| 25 | [технологи конструкторы Сводная по кандидатам](https://docs.google.com/spreadsheets/d/1qh-bC4RpoQGLRaHKb7A7xMXsxhByO30j3aVSA29Ys3Q/edit) | 5 | 26 | Export | Ярлык в папке Марьяны |
| 26 | [Candidates](https://docs.google.com/spreadsheets/d/1NhWpOARuT_RGkKC_D9vLCC_LsyyIlxsSNyUUuzGr0_8/edit) | 1 | 113 | Export | Прямая ссылка в группе |
| 27 | [Lead-forms_Майстри меблів](https://docs.google.com/spreadsheets/d/1y7RitbP6_8-2FE-f5HJ8el98G0qvyqn8r5Na13pewkI/edit) | 25 | 4439 | Export | Прямая ссылка в группе |
| 28 | [Lead-forms_конструктори_меблів](https://docs.google.com/spreadsheets/d/1UWkS3rIf0uYGFwfnaiHBvfZX2yTQhnBHZRAIb2JA8k8/edit) | 2 | 346 | Export | Прямая ссылка в группе |
| 29 | [Marketer_WP](https://docs.google.com/spreadsheets/d/1tCvnGAKKoWn-PmIIgP0o5JW4LMwmR562axz7EBnp44U/edit) | 3 | 864 | Export | Прямая ссылка в группе |
| 30 | [Project_Manager_WP](https://docs.google.com/spreadsheets/d/1XWxwEUCNTvdJrVssCZSkgJp6Ib9kJzHtjfBI4nhPBYM/edit) | 2 | 135 | Export | Прямая ссылка в группе |
| 31 | [Фото-Видео Майами/Тампа](https://docs.google.com/spreadsheets/d/1nFM0n6MF39RjKnppVRSFSnE77eYExJgUxXKsbYOq6OA/edit) | 10 | 16 | Export | Прямая ссылка в группе |
| 32 | [Сборщики мебели_WP](https://docs.google.com/spreadsheets/d/1ctwQJ16ixdi96DwN4AmGtrqxenKeSzowpccR2RZsL9Y/edit) | 2 | 168 | Export | Прямая ссылка в группе |
| 33 | [Employees Wall Panels](https://docs.google.com/spreadsheets/d/1A3kr57Wfa8i2RMdPa9d__BFpUOVoB83vOsoKhBdyVHI/edit) | 6 | 0 | Export | Сообщение не подтверждено |
| 34 | [Vacations - Report](https://docs.google.com/spreadsheets/d/19DcFRUL3GAUknYj_FCtsgwopn1VTPTfBuaXcLarOydU/edit) | 2 | 0 | Export | Прямая ссылка пользователя |

## Привязки по каждому листу

Ссылки ведут на конкретную вкладку Google Sheets. «Реестр источников» означает, что лист учтён в чтении, но его содержимое не выведено в соответствующий рабочий список.

### 1. ПМ

Происхождение: [Сводные по вакансиям](https://drive.google.com/drive/folders/1mcb5miaVVzoWwewP6GkbLre_UW62ESAb). Марьяна прислала папку в группе «Оцифровка HR». Эта таблица находится внутри папки. Также Марьяна переслала прямую ссылку от Viktoriya Nikolayeva 7 декабря, 22:03.

| Лист | Где используется | Строк подбора |
|---|---|---:|
| [2026](https://docs.google.com/spreadsheets/d/1rxoOL44FEcMvhM3RCitYRTyZVoMQErSGdtcUGdXRXck/edit#gid=1370646579) | Реестр источников; схема не распознана | — |
| [Лист1](https://docs.google.com/spreadsheets/d/1rxoOL44FEcMvhM3RCitYRTyZVoMQErSGdtcUGdXRXck/edit#gid=0) | Подбор; агрегаты Обзора и Аналитики | 12 |

### 2. Сборщики мебели

Происхождение: [Сводные по вакансиям](https://drive.google.com/drive/folders/1mcb5miaVVzoWwewP6GkbLre_UW62ESAb). Марьяна прислала папку в группе «Оцифровка HR». Эта таблица находится внутри папки.

| Лист | Где используется | Строк подбора |
|---|---|---:|
| [Лист1](https://docs.google.com/spreadsheets/d/10JTmeHP4ul0tGu6d1NqmyGAIFcCDxh1d3q-0ziotrgE/edit#gid=0) | Подбор; агрегаты Обзора и Аналитики | 12 |

### 3. Закупщики

Происхождение: [Сводные по вакансиям](https://drive.google.com/drive/folders/1mcb5miaVVzoWwewP6GkbLre_UW62ESAb). Марьяна прислала папку в группе «Оцифровка HR». Эта таблица находится внутри папки.

| Лист | Где используется | Строк подбора |
|---|---|---:|
| [2026](https://docs.google.com/spreadsheets/d/1wkuPQmGu1ktl4ZRon3kkavqdpN8u3OyTZATzAfrIb1g/edit#gid=1329795670) | Подбор; агрегаты Обзора и Аналитики | 72 |
| [архив](https://docs.google.com/spreadsheets/d/1wkuPQmGu1ktl4ZRon3kkavqdpN8u3OyTZATzAfrIb1g/edit#gid=0) | Архив; из рабочего подбора исключён | — |

### 4. ПМ ассистент

Происхождение: [Сводные по вакансиям](https://drive.google.com/drive/folders/1mcb5miaVVzoWwewP6GkbLre_UW62ESAb). Марьяна прислала папку в группе «Оцифровка HR». Эта таблица находится внутри папки.

| Лист | Где используется | Строк подбора |
|---|---|---:|
| [Лист1](https://docs.google.com/spreadsheets/d/1voiR1l9IQwZepcavTJpjwcrqlQ0Ll2ccbOICxBpgC5o/edit#gid=0) | Подбор; агрегаты Обзора и Аналитики | 48 |

### 5. Бухгалтер

Происхождение: [Сводные по вакансиям](https://drive.google.com/drive/folders/1mcb5miaVVzoWwewP6GkbLre_UW62ESAb). Марьяна прислала папку в группе «Оцифровка HR». Эта таблица находится внутри папки.

| Лист | Где используется | Строк подбора |
|---|---|---:|
| [Лист2](https://docs.google.com/spreadsheets/d/1E7de8CzERYiQI8SgK4C2aIUfOK_O5eY8yIuG8TyuUZY/edit#gid=362156656) | Подбор; агрегаты Обзора и Аналитики | 48 |
| [QB](https://docs.google.com/spreadsheets/d/1E7de8CzERYiQI8SgK4C2aIUfOK_O5eY8yIuG8TyuUZY/edit#gid=0) | Подбор; агрегаты Обзора и Аналитики | 5 |

### 6. Sales manager сводная

Происхождение: [Сводные по вакансиям](https://drive.google.com/drive/folders/1mcb5miaVVzoWwewP6GkbLre_UW62ESAb). Марьяна прислала папку в группе «Оцифровка HR». Эта таблица находится внутри папки.

| Лист | Где используется | Строк подбора |
|---|---|---:|
| [Лист8](https://docs.google.com/spreadsheets/d/1XFSTcw1mH5hSEZHmucCo6rwdAuItqRcw7wxEXYo7DdU/edit#gid=101804115) | Реестр источников; схема не распознана | — |
| [Лист7](https://docs.google.com/spreadsheets/d/1XFSTcw1mH5hSEZHmucCo6rwdAuItqRcw7wxEXYo7DdU/edit#gid=1221945012) | Реестр источников; схема не распознана | — |
| [Лист6](https://docs.google.com/spreadsheets/d/1XFSTcw1mH5hSEZHmucCo6rwdAuItqRcw7wxEXYo7DdU/edit#gid=1860477543) | Реестр источников; схема не распознана | — |
| [sales таргет](https://docs.google.com/spreadsheets/d/1XFSTcw1mH5hSEZHmucCo6rwdAuItqRcw7wxEXYo7DdU/edit#gid=495736135) | Подбор; агрегаты Обзора и Аналитики | 144 |
| [Лист3](https://docs.google.com/spreadsheets/d/1XFSTcw1mH5hSEZHmucCo6rwdAuItqRcw7wxEXYo7DdU/edit#gid=507788148) | Подбор; агрегаты Обзора и Аналитики | 49 |
| [Лист2](https://docs.google.com/spreadsheets/d/1XFSTcw1mH5hSEZHmucCo6rwdAuItqRcw7wxEXYo7DdU/edit#gid=586533306) | Подбор; агрегаты Обзора и Аналитики | 119 |
| [Украина ](https://docs.google.com/spreadsheets/d/1XFSTcw1mH5hSEZHmucCo6rwdAuItqRcw7wxEXYo7DdU/edit#gid=0) | Подбор; агрегаты Обзора и Аналитики | 261 |

### 7. Все вакансии

Происхождение: [Сводные по вакансиям](https://drive.google.com/drive/folders/1mcb5miaVVzoWwewP6GkbLre_UW62ESAb). Марьяна прислала папку в группе «Оцифровка HR». Эта таблица находится внутри папки.

| Лист | Где используется | Строк подбора |
|---|---|---:|
| [Active Vacancies](https://docs.google.com/spreadsheets/d/1i8CTTwTJp4b_Rgf_gprMfOGDHEpYTi-5xYhP9CSAsCY/edit#gid=0) | Реестр источников; отдельный список вакансий пока не реализован | — |
| [Dashboard](https://docs.google.com/spreadsheets/d/1i8CTTwTJp4b_Rgf_gprMfOGDHEpYTi-5xYhP9CSAsCY/edit#gid=153423441) | Реестр источников; отдельный список вакансий пока не реализован | — |
| [3 line target](https://docs.google.com/spreadsheets/d/1i8CTTwTJp4b_Rgf_gprMfOGDHEpYTi-5xYhP9CSAsCY/edit#gid=892067950) | Реестр источников; отдельный список вакансий пока не реализован | — |
| [1 line](https://docs.google.com/spreadsheets/d/1i8CTTwTJp4b_Rgf_gprMfOGDHEpYTi-5xYhP9CSAsCY/edit#gid=29025895) | Реестр источников; отдельный список вакансий пока не реализован | — |
| [Лист5](https://docs.google.com/spreadsheets/d/1i8CTTwTJp4b_Rgf_gprMfOGDHEpYTi-5xYhP9CSAsCY/edit#gid=1252742522) | Реестр источников; отдельный список вакансий пока не реализован | — |

### 8. Business Development Manager

Происхождение: [Сводные по вакансиям](https://drive.google.com/drive/folders/1mcb5miaVVzoWwewP6GkbLre_UW62ESAb). Марьяна прислала папку в группе «Оцифровка HR». Эта таблица находится внутри папки.

| Лист | Где используется | Строк подбора |
|---|---|---:|
| [Лист1](https://docs.google.com/spreadsheets/d/1wgp6NuzNFVRd7xJiLgOTBKI77wfvDCHD5VPIdoANAQI/edit#gid=0) | Подбор; агрегаты Обзора и Аналитики | 3 |

### 9. Ассистенты - кандидаты

Происхождение: [Сводные по вакансиям](https://drive.google.com/drive/folders/1mcb5miaVVzoWwewP6GkbLre_UW62ESAb). Марьяна прислала папку в группе «Оцифровка HR». Эта таблица находится внутри папки.

| Лист | Где используется | Строк подбора |
|---|---|---:|
| [Лист4](https://docs.google.com/spreadsheets/d/1aC4W_9rY5K9KEfYKziU_-RoMlqiDJfa_nv7MYVcUUkM/edit#gid=498683979) | Подбор; агрегаты Обзора и Аналитики | 22 |
| [Лист2](https://docs.google.com/spreadsheets/d/1aC4W_9rY5K9KEfYKziU_-RoMlqiDJfa_nv7MYVcUUkM/edit#gid=470900576) | Подбор; агрегаты Обзора и Аналитики | 46 |
| [Лист1](https://docs.google.com/spreadsheets/d/1aC4W_9rY5K9KEfYKziU_-RoMlqiDJfa_nv7MYVcUUkM/edit#gid=0) | Подбор; агрегаты Обзора и Аналитики | 149 |
| [Ассистенты И](https://docs.google.com/spreadsheets/d/1aC4W_9rY5K9KEfYKziU_-RoMlqiDJfa_nv7MYVcUUkM/edit#gid=64243432) | Подбор; агрегаты Обзора и Аналитики | 40 |

### 10. СОО операційний директор

Происхождение: [Сводные по вакансиям](https://drive.google.com/drive/folders/1mcb5miaVVzoWwewP6GkbLre_UW62ESAb). Марьяна прислала папку в группе «Оцифровка HR». Эта таблица находится внутри папки.

| Лист | Где используется | Строк подбора |
|---|---|---:|
| [соо](https://docs.google.com/spreadsheets/d/1_H39ZvMMm08vgfRFQ-Fs2OJisiYsEYKs0goFE8IDPXI/edit#gid=0) | Подбор; агрегаты Обзора и Аналитики | 95 |
| [таргет](https://docs.google.com/spreadsheets/d/1_H39ZvMMm08vgfRFQ-Fs2OJisiYsEYKs0goFE8IDPXI/edit#gid=840579907) | Подбор; агрегаты Обзора и Аналитики | 480 |

### 11. AI Business Automation Specialist

Происхождение: [Сводные по вакансиям](https://drive.google.com/drive/folders/1mcb5miaVVzoWwewP6GkbLre_UW62ESAb). Марьяна прислала папку в группе «Оцифровка HR». Эта таблица находится внутри папки.

| Лист | Где используется | Строк подбора |
|---|---|---:|
| [Лист1](https://docs.google.com/spreadsheets/d/1WeekeJKt0Rg5z1XM-pSb3kEIjRgVJPdURaPiN5Vmly0/edit#gid=0) | Подбор; агрегаты Обзора и Аналитики | 3 |

### 12. Кошторисники

Происхождение: [Сводные по вакансиям](https://drive.google.com/drive/folders/1mcb5miaVVzoWwewP6GkbLre_UW62ESAb). Марьяна прислала папку в группе «Оцифровка HR». Эта таблица находится внутри папки.

| Лист | Где используется | Строк подбора |
|---|---|---:|
| [Лист1](https://docs.google.com/spreadsheets/d/1d7gUXz1Tma8GSgUNIz7NOF4r6NqNB8VtdHkxx8_mN0Y/edit#gid=0) | Подбор; агрегаты Обзора и Аналитики | 55 |

### 13. Финансовый директор

Происхождение: [Сводные по вакансиям](https://drive.google.com/drive/folders/1mcb5miaVVzoWwewP6GkbLre_UW62ESAb). Марьяна прислала папку в группе «Оцифровка HR». Эта таблица находится внутри папки.

| Лист | Где используется | Строк подбора |
|---|---|---:|
| [Лист2](https://docs.google.com/spreadsheets/d/1ajHdopHIYAAgsODI4rlKX-RRXBSLf2koKiq2TBa0f5c/edit#gid=422445225) | Подбор; агрегаты Обзора и Аналитики | 46 |
| [Лист1](https://docs.google.com/spreadsheets/d/1ajHdopHIYAAgsODI4rlKX-RRXBSLf2koKiq2TBa0f5c/edit#gid=0) | Подбор; агрегаты Обзора и Аналитики | 103 |

### 14. Конструктор (Mozaik)

Происхождение: [Сводные по вакансиям](https://drive.google.com/drive/folders/1mcb5miaVVzoWwewP6GkbLre_UW62ESAb). Марьяна прислала папку в группе «Оцифровка HR». Эта таблица находится внутри папки.

| Лист | Где используется | Строк подбора |
|---|---|---:|
| [Лист1](https://docs.google.com/spreadsheets/d/18IzVKt0a-sVAz69fa71e9Aur2z9QFKiG3PGiHMc86jA/edit#gid=0) | Реестр источников; схема не распознана | — |

### 15. Sketchup дизайнеры

Происхождение: [Сводные по вакансиям](https://drive.google.com/drive/folders/1mcb5miaVVzoWwewP6GkbLre_UW62ESAb). Марьяна прислала папку в группе «Оцифровка HR». Эта таблица находится внутри папки.

| Лист | Где используется | Строк подбора |
|---|---|---:|
| [Лист1](https://docs.google.com/spreadsheets/d/1CD2ztNo1yelYG5TJstgoleg3snb-fD0IkC8JQ5TSaxM/edit#gid=0) | Подбор; агрегаты Обзора и Аналитики | 42 |

### 16. Копия Кандидати

Происхождение: [Сводные по вакансиям](https://drive.google.com/drive/folders/1mcb5miaVVzoWwewP6GkbLre_UW62ESAb). Марьяна прислала папку в группе «Оцифровка HR». Эта таблица находится внутри папки.

| Лист | Где используется | Строк подбора |
|---|---|---:|
| [Sketchup](https://docs.google.com/spreadsheets/d/17-iHUQprSRAwjfLAb449EOUV4LBJSpunrykdDcgi3Bo/edit#gid=1702494680) | Архив; из рабочего подбора исключён | — |
| [1.05.2026](https://docs.google.com/spreadsheets/d/17-iHUQprSRAwjfLAb449EOUV4LBJSpunrykdDcgi3Bo/edit#gid=767938705) | Архив; из рабочего подбора исключён | — |
| [23.04.2026](https://docs.google.com/spreadsheets/d/17-iHUQprSRAwjfLAb449EOUV4LBJSpunrykdDcgi3Bo/edit#gid=1142676238) | Архив; из рабочего подбора исключён | — |
| [17.03.2026](https://docs.google.com/spreadsheets/d/17-iHUQprSRAwjfLAb449EOUV4LBJSpunrykdDcgi3Bo/edit#gid=2095755987) | Архив; из рабочего подбора исключён | — |
| [дизайнери](https://docs.google.com/spreadsheets/d/17-iHUQprSRAwjfLAb449EOUV4LBJSpunrykdDcgi3Bo/edit#gid=1507358966) | Архив; из рабочего подбора исключён | — |
| [Візуалізатори](https://docs.google.com/spreadsheets/d/17-iHUQprSRAwjfLAb449EOUV4LBJSpunrykdDcgi3Bo/edit#gid=581082348) | Архив; из рабочего подбора исключён | — |
| [28.11.2025](https://docs.google.com/spreadsheets/d/17-iHUQprSRAwjfLAb449EOUV4LBJSpunrykdDcgi3Bo/edit#gid=781920024) | Архив; из рабочего подбора исключён | — |
| [07.11.2025](https://docs.google.com/spreadsheets/d/17-iHUQprSRAwjfLAb449EOUV4LBJSpunrykdDcgi3Bo/edit#gid=1153484446) | Архив; из рабочего подбора исключён | — |
| [29.10.2025](https://docs.google.com/spreadsheets/d/17-iHUQprSRAwjfLAb449EOUV4LBJSpunrykdDcgi3Bo/edit#gid=628918897) | Архив; из рабочего подбора исключён | — |
| [23.10.2025](https://docs.google.com/spreadsheets/d/17-iHUQprSRAwjfLAb449EOUV4LBJSpunrykdDcgi3Bo/edit#gid=1031596783) | Архив; из рабочего подбора исключён | — |
| [07.10.2025](https://docs.google.com/spreadsheets/d/17-iHUQprSRAwjfLAb449EOUV4LBJSpunrykdDcgi3Bo/edit#gid=529765600) | Архив; из рабочего подбора исключён | — |
| [30.09.2025](https://docs.google.com/spreadsheets/d/17-iHUQprSRAwjfLAb449EOUV4LBJSpunrykdDcgi3Bo/edit#gid=717255840) | Архив; из рабочего подбора исключён | — |
| [26.09.2025](https://docs.google.com/spreadsheets/d/17-iHUQprSRAwjfLAb449EOUV4LBJSpunrykdDcgi3Bo/edit#gid=1366271391) | Архив; из рабочего подбора исключён | — |
| [24.09.2025](https://docs.google.com/spreadsheets/d/17-iHUQprSRAwjfLAb449EOUV4LBJSpunrykdDcgi3Bo/edit#gid=1707965044) | Архив; из рабочего подбора исключён | — |
| [18.09.2025](https://docs.google.com/spreadsheets/d/17-iHUQprSRAwjfLAb449EOUV4LBJSpunrykdDcgi3Bo/edit#gid=274201929) | Архив; из рабочего подбора исключён | — |
| [12.09.2025](https://docs.google.com/spreadsheets/d/17-iHUQprSRAwjfLAb449EOUV4LBJSpunrykdDcgi3Bo/edit#gid=1853820567) | Архив; из рабочего подбора исключён | — |
| [10.09.2025](https://docs.google.com/spreadsheets/d/17-iHUQprSRAwjfLAb449EOUV4LBJSpunrykdDcgi3Bo/edit#gid=30967444) | Архив; из рабочего подбора исключён | — |
| [27.08.2025](https://docs.google.com/spreadsheets/d/17-iHUQprSRAwjfLAb449EOUV4LBJSpunrykdDcgi3Bo/edit#gid=1053934231) | Архив; из рабочего подбора исключён | — |
| [07.08.2025](https://docs.google.com/spreadsheets/d/17-iHUQprSRAwjfLAb449EOUV4LBJSpunrykdDcgi3Bo/edit#gid=318219238) | Архив; из рабочего подбора исключён | — |
| [24.07.2025](https://docs.google.com/spreadsheets/d/17-iHUQprSRAwjfLAb449EOUV4LBJSpunrykdDcgi3Bo/edit#gid=1428467730) | Архив; из рабочего подбора исключён | — |
| [14.07.2025](https://docs.google.com/spreadsheets/d/17-iHUQprSRAwjfLAb449EOUV4LBJSpunrykdDcgi3Bo/edit#gid=729511795) | Архив; из рабочего подбора исключён | — |
| [07.07.2025](https://docs.google.com/spreadsheets/d/17-iHUQprSRAwjfLAb449EOUV4LBJSpunrykdDcgi3Bo/edit#gid=1640805716) | Архив; из рабочего подбора исключён | — |
| [24.06.2025](https://docs.google.com/spreadsheets/d/17-iHUQprSRAwjfLAb449EOUV4LBJSpunrykdDcgi3Bo/edit#gid=1489720659) | Архив; из рабочего подбора исключён | — |
| [18.06.2025](https://docs.google.com/spreadsheets/d/17-iHUQprSRAwjfLAb449EOUV4LBJSpunrykdDcgi3Bo/edit#gid=983895556) | Архив; из рабочего подбора исключён | — |
| [10.06.2025](https://docs.google.com/spreadsheets/d/17-iHUQprSRAwjfLAb449EOUV4LBJSpunrykdDcgi3Bo/edit#gid=164497563) | Архив; из рабочего подбора исключён | — |
| [04.06.2025](https://docs.google.com/spreadsheets/d/17-iHUQprSRAwjfLAb449EOUV4LBJSpunrykdDcgi3Bo/edit#gid=585825525) | Архив; из рабочего подбора исключён | — |
| [27.05.2025](https://docs.google.com/spreadsheets/d/17-iHUQprSRAwjfLAb449EOUV4LBJSpunrykdDcgi3Bo/edit#gid=970769676) | Архив; из рабочего подбора исключён | — |
| [23.05.2025](https://docs.google.com/spreadsheets/d/17-iHUQprSRAwjfLAb449EOUV4LBJSpunrykdDcgi3Bo/edit#gid=1444709030) | Архив; из рабочего подбора исключён | — |
| [20.05.2025](https://docs.google.com/spreadsheets/d/17-iHUQprSRAwjfLAb449EOUV4LBJSpunrykdDcgi3Bo/edit#gid=55927313) | Архив; из рабочего подбора исключён | — |
| [16.05.2025](https://docs.google.com/spreadsheets/d/17-iHUQprSRAwjfLAb449EOUV4LBJSpunrykdDcgi3Bo/edit#gid=447578254) | Архив; из рабочего подбора исключён | — |
| [13.05.2025](https://docs.google.com/spreadsheets/d/17-iHUQprSRAwjfLAb449EOUV4LBJSpunrykdDcgi3Bo/edit#gid=754841884) | Архив; из рабочего подбора исключён | — |
| [09.05.2025](https://docs.google.com/spreadsheets/d/17-iHUQprSRAwjfLAb449EOUV4LBJSpunrykdDcgi3Bo/edit#gid=0) | Архив; из рабочего подбора исключён | — |
| [Лист34](https://docs.google.com/spreadsheets/d/17-iHUQprSRAwjfLAb449EOUV4LBJSpunrykdDcgi3Bo/edit#gid=2088366359) | Архив; из рабочего подбора исключён | — |

### 17. Директор по реализации

Происхождение: [Сводные по вакансиям](https://drive.google.com/drive/folders/1mcb5miaVVzoWwewP6GkbLre_UW62ESAb). Марьяна прислала папку в группе «Оцифровка HR». Эта таблица находится внутри папки.

| Лист | Где используется | Строк подбора |
|---|---|---:|
| [таргет](https://docs.google.com/spreadsheets/d/1Z2XQp9WZpyVGvW9_48tP9wG3KPVRlJL7QsOFDbau-q0/edit#gid=0) | Реестр источников; схема не распознана | — |
| [ворк](https://docs.google.com/spreadsheets/d/1Z2XQp9WZpyVGvW9_48tP9wG3KPVRlJL7QsOFDbau-q0/edit#gid=1690587035) | Реестр источников; схема не распознана | — |

### 18. Главный конструктор технолог

Происхождение: [Сводные по вакансиям](https://drive.google.com/drive/folders/1mcb5miaVVzoWwewP6GkbLre_UW62ESAb). Марьяна прислала папку в группе «Оцифровка HR». Эта таблица находится внутри папки.

| Лист | Где используется | Строк подбора |
|---|---|---:|
| [Лист1](https://docs.google.com/spreadsheets/d/1M9xrRyUH1BP9NyZJASeUj6iAt8juo-mXK_uonPCRRLc/edit#gid=0) | Подбор; агрегаты Обзора и Аналитики | 78 |
| [Лист2](https://docs.google.com/spreadsheets/d/1M9xrRyUH1BP9NyZJASeUj6iAt8juo-mXK_uonPCRRLc/edit#gid=1714341802) | Подбор; агрегаты Обзора и Аналитики | 3 |

### 19. Head of sales

Происхождение: [Сводные по вакансиям](https://drive.google.com/drive/folders/1mcb5miaVVzoWwewP6GkbLre_UW62ESAb). Марьяна прислала папку в группе «Оцифровка HR». Эта таблица находится внутри папки.

| Лист | Где используется | Строк подбора |
|---|---|---:|
| [таргет](https://docs.google.com/spreadsheets/d/1xxX-Kp77Km9iWH4M1pHpSy-YXeEoEuohZLYM5aYz-K0/edit#gid=0) | Подбор; агрегаты Обзора и Аналитики | 273 |

### 20. ССО Коммерческий директор

Происхождение: [Сводные по вакансиям](https://drive.google.com/drive/folders/1mcb5miaVVzoWwewP6GkbLre_UW62ESAb). Марьяна прислала папку в группе «Оцифровка HR». Эта таблица находится внутри папки.

| Лист | Где используется | Строк подбора |
|---|---|---:|
| [Лист1](https://docs.google.com/spreadsheets/d/1tcWgMpiMckNmgZM9FpuKSbdIiNV78L_89BCEbex2bds/edit#gid=0) | Подбор; агрегаты Обзора и Аналитики | 54 |

### 21. Клиент менеджер

Происхождение: [Сводные по вакансиям](https://drive.google.com/drive/folders/1mcb5miaVVzoWwewP6GkbLre_UW62ESAb). Марьяна прислала папку в группе «Оцифровка HR». Эта таблица находится внутри папки.

| Лист | Где используется | Строк подбора |
|---|---|---:|
| [Лист1](https://docs.google.com/spreadsheets/d/11L4q8krQNFEscj0T2IqHMpZTxiCVucYgxM1qfiY5C2I/edit#gid=0) | Подбор; агрегаты Обзора и Аналитики | 29 |

### 22. Sales_Manager_WP

Происхождение: сообщение в группе «Оцифровка HR». Переслано Марьяной от Viktoriya Nikolayeva 7 декабря, 22:03.

| Лист | Где используется | Строк подбора |
|---|---|---:|
| [SM](https://docs.google.com/spreadsheets/d/1hjWTCozDHu_LyJNEsxwJqc8QCTD7dRl1Ta6DrxZv3ck/edit#gid=0) | Подбор; агрегаты Обзора и Аналитики | 28 |

### 23. Маркетолог

Происхождение: сообщение в группе «Оцифровка HR». Переслано Марьяной от Viktoriya Nikolayeva 7 декабря в 22:03; повторно отправлено Марьяной в 22:10.

| Лист | Где используется | Строк подбора |
|---|---|---:|
| [Лист1](https://docs.google.com/spreadsheets/d/1fSccL0JWEFYVGDIC9x-q0PffZ4p8dFU92f7dweE6QNA/edit#gid=0) | Подбор; агрегаты Обзора и Аналитики | 364 |

### 24. Candidates local sales

Происхождение: сообщение в группе «Оцифровка HR». Переслано Марьяной от Viktoriya Nikolayeva 7 декабря, 22:03.

| Лист | Где используется | Строк подбора |
|---|---|---:|
| [Sheet1](https://docs.google.com/spreadsheets/d/115-sruodjOin1hqFO0-EGecKndSz3XcP_XcuClLhZJQ/edit#gid=0) | Подбор; агрегаты Обзора и Аналитики | 77 |
| [Таргет Партнер-Дизайнер](https://docs.google.com/spreadsheets/d/115-sruodjOin1hqFO0-EGecKndSz3XcP_XcuClLhZJQ/edit#gid=813758245) | Реестр источников; схема не распознана | — |
| [Подбор Январь 2026](https://docs.google.com/spreadsheets/d/115-sruodjOin1hqFO0-EGecKndSz3XcP_XcuClLhZJQ/edit#gid=669330932) | Подбор; агрегаты Обзора и Аналитики | 3 |
| [ Дизы Подбор Январь 2026](https://docs.google.com/spreadsheets/d/115-sruodjOin1hqFO0-EGecKndSz3XcP_XcuClLhZJQ/edit#gid=1245953329) | Подбор; агрегаты Обзора и Аналитики | 32 |
| [Удалённый сейлз Подбор Январь 2026](https://docs.google.com/spreadsheets/d/115-sruodjOin1hqFO0-EGecKndSz3XcP_XcuClLhZJQ/edit#gid=1409564706) | Подбор; агрегаты Обзора и Аналитики | 244 |
| [ Managing Partner](https://docs.google.com/spreadsheets/d/115-sruodjOin1hqFO0-EGecKndSz3XcP_XcuClLhZJQ/edit#gid=661699607) | Подбор; агрегаты Обзора и Аналитики | 46 |
| [Partner Interior Designer / High-Ticket Design Sales Partner](https://docs.google.com/spreadsheets/d/115-sruodjOin1hqFO0-EGecKndSz3XcP_XcuClLhZJQ/edit#gid=2090472672) | Подбор; агрегаты Обзора и Аналитики | 5 |
| [Interior Designer / Managing Partner – Miami 03.06](https://docs.google.com/spreadsheets/d/115-sruodjOin1hqFO0-EGecKndSz3XcP_XcuClLhZJQ/edit#gid=1871272707) | Подбор; агрегаты Обзора и Аналитики | 8 |
| [ Partner Interior Designer/Sales Partner 03.06](https://docs.google.com/spreadsheets/d/115-sruodjOin1hqFO0-EGecKndSz3XcP_XcuClLhZJQ/edit#gid=1111405395) | Подбор; агрегаты Обзора и Аналитики | 10 |
| [Construction Sales Manager \| Luxury Remodeling & Home Additions](https://docs.google.com/spreadsheets/d/115-sruodjOin1hqFO0-EGecKndSz3XcP_XcuClLhZJQ/edit#gid=2069719991) | Подбор; агрегаты Обзора и Аналитики | 14 |
| [LUXURY REMODELING SALES CONSULTANT](https://docs.google.com/spreadsheets/d/115-sruodjOin1hqFO0-EGecKndSz3XcP_XcuClLhZJQ/edit#gid=608654558) | Подбор; агрегаты Обзора и Аналитики | 18 |
| [Sales Partner / Managing Partner – Luxury Remodeling & Construction](https://docs.google.com/spreadsheets/d/115-sruodjOin1hqFO0-EGecKndSz3XcP_XcuClLhZJQ/edit#gid=844931812) | Подбор; агрегаты Обзора и Аналитики | 24 |
| [Target](https://docs.google.com/spreadsheets/d/115-sruodjOin1hqFO0-EGecKndSz3XcP_XcuClLhZJQ/edit#gid=1829495788) | Подбор; агрегаты Обзора и Аналитики | 73 |
| [SALES EXECUTIVE – HIGH-TICKET REMODELING PROJECTS](https://docs.google.com/spreadsheets/d/115-sruodjOin1hqFO0-EGecKndSz3XcP_XcuClLhZJQ/edit#gid=193195073) | Подбор; агрегаты Обзора и Аналитики | 27 |
| [Luxury Sales Executive](https://docs.google.com/spreadsheets/d/115-sruodjOin1hqFO0-EGecKndSz3XcP_XcuClLhZJQ/edit#gid=681787033) | Подбор; агрегаты Обзора и Аналитики | 42 |

### 25. технологи конструкторы Сводная по кандидатам

Происхождение: [Сводные по вакансиям](https://drive.google.com/drive/folders/1mcb5miaVVzoWwewP6GkbLre_UW62ESAb). Таблица открывается через ярлык «технологи конструкторы Сводная по кандидатам» внутри присланной папки. Также Марьяна переслала прямую ссылку от Viktoriya Nikolayeva 7 декабря, 22:03.

| Лист | Где используется | Строк подбора |
|---|---|---:|
| [новые](https://docs.google.com/spreadsheets/d/1qh-bC4RpoQGLRaHKb7A7xMXsxhByO30j3aVSA29Ys3Q/edit#gid=554762273) | Подбор; агрегаты Обзора и Аналитики | 10 |
| [таргет](https://docs.google.com/spreadsheets/d/1qh-bC4RpoQGLRaHKb7A7xMXsxhByO30j3aVSA29Ys3Q/edit#gid=1428442178) | Реестр источников; схема не распознана | — |
| [Лист4](https://docs.google.com/spreadsheets/d/1qh-bC4RpoQGLRaHKb7A7xMXsxhByO30j3aVSA29Ys3Q/edit#gid=1301896626) | Подбор; агрегаты Обзора и Аналитики | 16 |
| [Лист1](https://docs.google.com/spreadsheets/d/1qh-bC4RpoQGLRaHKb7A7xMXsxhByO30j3aVSA29Ys3Q/edit#gid=0) | Реестр источников; схема не распознана | — |
| [Лист2](https://docs.google.com/spreadsheets/d/1qh-bC4RpoQGLRaHKb7A7xMXsxhByO30j3aVSA29Ys3Q/edit#gid=290073206) | Реестр источников; схема не распознана | — |

### 26. Candidates

Происхождение: сообщение в группе «Оцифровка HR». Марьяна прислала ссылку 7 декабря в 22:08 и подписала: «это американский звонильщик для прозвона инвесторов».

| Лист | Где используется | Строк подбора |
|---|---|---:|
| [Candidats](https://docs.google.com/spreadsheets/d/1NhWpOARuT_RGkKC_D9vLCC_LsyyIlxsSNyUUuzGr0_8/edit#gid=1494508039) | Подбор; агрегаты Обзора и Аналитики | 113 |

### 27. Lead-forms_Майстри меблів

Происхождение: сообщение в группе «Оцифровка HR». Марьяна прислала ссылку 7 декабря, 23:09.

| Лист | Где используется | Строк подбора |
|---|---|---:|
| [SalesM4](https://docs.google.com/spreadsheets/d/1y7RitbP6_8-2FE-f5HJ8el98G0qvyqn8r5Na13pewkI/edit#gid=1060267286) | Подбор; агрегаты Обзора и Аналитики | 452 |
| [Субпідряд](https://docs.google.com/spreadsheets/d/1y7RitbP6_8-2FE-f5HJ8el98G0qvyqn8r5Na13pewkI/edit#gid=1552320401) | Подбор; агрегаты Обзора и Аналитики | 51 |
| [ProductionSupervisor](https://docs.google.com/spreadsheets/d/1y7RitbP6_8-2FE-f5HJ8el98G0qvyqn8r5Na13pewkI/edit#gid=398189397) | Подбор; агрегаты Обзора и Аналитики | 41 |
| [SalesM3](https://docs.google.com/spreadsheets/d/1y7RitbP6_8-2FE-f5HJ8el98G0qvyqn8r5Na13pewkI/edit#gid=1435196092) | Подбор; агрегаты Обзора и Аналитики | 248 |
| [3DVisualizer](https://docs.google.com/spreadsheets/d/1y7RitbP6_8-2FE-f5HJ8el98G0qvyqn8r5Na13pewkI/edit#gid=2004405900) | Подбор; агрегаты Обзора и Аналитики | 304 |
| [HeadOfConstructionDppt](https://docs.google.com/spreadsheets/d/1y7RitbP6_8-2FE-f5HJ8el98G0qvyqn8r5Na13pewkI/edit#gid=1343251151) | Подбор; агрегаты Обзора и Аналитики | 116 |
| [Директор з реалізації](https://docs.google.com/spreadsheets/d/1y7RitbP6_8-2FE-f5HJ8el98G0qvyqn8r5Na13pewkI/edit#gid=1178556469) | Подбор; агрегаты Обзора и Аналитики | 110 |
| [HeadOfInstallationDppt](https://docs.google.com/spreadsheets/d/1y7RitbP6_8-2FE-f5HJ8el98G0qvyqn8r5Na13pewkI/edit#gid=630761241) | Подбор; агрегаты Обзора и Аналитики | 146 |
| [InteriorDesignerPartner](https://docs.google.com/spreadsheets/d/1y7RitbP6_8-2FE-f5HJ8el98G0qvyqn8r5Na13pewkI/edit#gid=1603368753) | Подбор; агрегаты Обзора и Аналитики | 38 |
| [HeadOfSales](https://docs.google.com/spreadsheets/d/1y7RitbP6_8-2FE-f5HJ8el98G0qvyqn8r5Na13pewkI/edit#gid=1920593366) | Подбор; агрегаты Обзора и Аналитики | 398 |
| [ProductionManager](https://docs.google.com/spreadsheets/d/1y7RitbP6_8-2FE-f5HJ8el98G0qvyqn8r5Na13pewkI/edit#gid=298508100) | Подбор; агрегаты Обзора и Аналитики | 36 |
| [ChiefCommercialOfficer](https://docs.google.com/spreadsheets/d/1y7RitbP6_8-2FE-f5HJ8el98G0qvyqn8r5Na13pewkI/edit#gid=1147565184) | Подбор; агрегаты Обзора и Аналитики | 106 |
| [GlassProductionSpecialists](https://docs.google.com/spreadsheets/d/1y7RitbP6_8-2FE-f5HJ8el98G0qvyqn8r5Na13pewkI/edit#gid=2123164051) | Подбор; агрегаты Обзора и Аналитики | 18 |
| [FurnitureAssemblyTechnician](https://docs.google.com/spreadsheets/d/1y7RitbP6_8-2FE-f5HJ8el98G0qvyqn8r5Na13pewkI/edit#gid=880393872) | Подбор; агрегаты Обзора и Аналитики | 107 |
| [Projects](https://docs.google.com/spreadsheets/d/1y7RitbP6_8-2FE-f5HJ8el98G0qvyqn8r5Na13pewkI/edit#gid=1005880433) | Подбор; агрегаты Обзора и Аналитики | 41 |
| [ProjectM](https://docs.google.com/spreadsheets/d/1y7RitbP6_8-2FE-f5HJ8el98G0qvyqn8r5Na13pewkI/edit#gid=2144319068) | Подбор; агрегаты Обзора и Аналитики | 137 |
| [SalesM2](https://docs.google.com/spreadsheets/d/1y7RitbP6_8-2FE-f5HJ8el98G0qvyqn8r5Na13pewkI/edit#gid=304922248) | Подбор; агрегаты Обзора и Аналитики | 32 |
| [SalesM](https://docs.google.com/spreadsheets/d/1y7RitbP6_8-2FE-f5HJ8el98G0qvyqn8r5Na13pewkI/edit#gid=407330890) | Подбор; агрегаты Обзора и Аналитики | 732 |
| [Майстер меблів](https://docs.google.com/spreadsheets/d/1y7RitbP6_8-2FE-f5HJ8el98G0qvyqn8r5Na13pewkI/edit#gid=0) | Подбор; агрегаты Обзора и Аналитики | 309 |
| [Edge Bander](https://docs.google.com/spreadsheets/d/1y7RitbP6_8-2FE-f5HJ8el98G0qvyqn8r5Na13pewkI/edit#gid=1286449494) | Подбор; агрегаты Обзора и Аналитики | 3 |
| [Panel Saw](https://docs.google.com/spreadsheets/d/1y7RitbP6_8-2FE-f5HJ8el98G0qvyqn8r5Na13pewkI/edit#gid=1084921969) | Подбор; агрегаты Обзора и Аналитики | 1 |
| [Designers](https://docs.google.com/spreadsheets/d/1y7RitbP6_8-2FE-f5HJ8el98G0qvyqn8r5Na13pewkI/edit#gid=1440134738) | Подбор; агрегаты Обзора и Аналитики | 833 |
| [CNC Router](https://docs.google.com/spreadsheets/d/1y7RitbP6_8-2FE-f5HJ8el98G0qvyqn8r5Na13pewkI/edit#gid=1019094754) | Подбор; агрегаты Обзора и Аналитики | 12 |
| [Плиточники](https://docs.google.com/spreadsheets/d/1y7RitbP6_8-2FE-f5HJ8el98G0qvyqn8r5Na13pewkI/edit#gid=1868057355) | Подбор; агрегаты Обзора и Аналитики | 14 |
| [Майстер_меблів_Чікаго](https://docs.google.com/spreadsheets/d/1y7RitbP6_8-2FE-f5HJ8el98G0qvyqn8r5Na13pewkI/edit#gid=223249143) | Подбор; агрегаты Обзора и Аналитики | 154 |

### 28. Lead-forms_конструктори_меблів

Происхождение: сообщение в группе «Оцифровка HR». Марьяна прислала ссылку 7 декабря, 23:09.

| Лист | Где используется | Строк подбора |
|---|---|---:|
| [Аркуш1](https://docs.google.com/spreadsheets/d/1UWkS3rIf0uYGFwfnaiHBvfZX2yTQhnBHZRAIb2JA8k8/edit#gid=0) | Подбор; агрегаты Обзора и Аналитики | 193 |
| [Аркуш2](https://docs.google.com/spreadsheets/d/1UWkS3rIf0uYGFwfnaiHBvfZX2yTQhnBHZRAIb2JA8k8/edit#gid=1180903094) | Подбор; агрегаты Обзора и Аналитики | 153 |

### 29. Marketer_WP

Происхождение: сообщение в группе «Оцифровка HR». Марьяна прислала ссылку 7 декабря, 23:10.

| Лист | Где используется | Строк подбора |
|---|---|---:|
| [маркетолог](https://docs.google.com/spreadsheets/d/1tCvnGAKKoWn-PmIIgP0o5JW4LMwmR562axz7EBnp44U/edit#gid=0) | Подбор; агрегаты Обзора и Аналитики | 126 |
| [маркетолог2](https://docs.google.com/spreadsheets/d/1tCvnGAKKoWn-PmIIgP0o5JW4LMwmR562axz7EBnp44U/edit#gid=1753401078) | Подбор; агрегаты Обзора и Аналитики | 228 |
| [Marketer_RU](https://docs.google.com/spreadsheets/d/1tCvnGAKKoWn-PmIIgP0o5JW4LMwmR562axz7EBnp44U/edit#gid=1076546191) | Подбор; агрегаты Обзора и Аналитики | 510 |

### 30. Project_Manager_WP

Происхождение: сообщение в группе «Оцифровка HR». Марьяна прислала ссылку 7 декабря, 23:10.

| Лист | Где используется | Строк подбора |
|---|---|---:|
| [Sheet1](https://docs.google.com/spreadsheets/d/1XWxwEUCNTvdJrVssCZSkgJp6Ib9kJzHtjfBI4nhPBYM/edit#gid=0) | Пустой лист; реестр источников | — |
| [Project Manager](https://docs.google.com/spreadsheets/d/1XWxwEUCNTvdJrVssCZSkgJp6Ib9kJzHtjfBI4nhPBYM/edit#gid=1520503691) | Подбор; агрегаты Обзора и Аналитики | 135 |

### 31. Фото-Видео Майами/Тампа

Происхождение: сообщение в группе «Оцифровка HR». Марьяна прислала ссылку 7 декабря, 23:12.

| Лист | Где используется | Строк подбора |
|---|---|---:|
| [Контент](https://docs.google.com/spreadsheets/d/1nFM0n6MF39RjKnppVRSFSnE77eYExJgUxXKsbYOq6OA/edit#gid=1346147711) | Подбор; агрегаты Обзора и Аналитики | 2 |
| [Видео](https://docs.google.com/spreadsheets/d/1nFM0n6MF39RjKnppVRSFSnE77eYExJgUxXKsbYOq6OA/edit#gid=978393125) | Подбор; агрегаты Обзора и Аналитики | 12 |
| [Лендинг дизайн](https://docs.google.com/spreadsheets/d/1nFM0n6MF39RjKnppVRSFSnE77eYExJgUxXKsbYOq6OA/edit#gid=596861981) | Реестр источников; схема не распознана | — |
| [Фото-Видео](https://docs.google.com/spreadsheets/d/1nFM0n6MF39RjKnppVRSFSnE77eYExJgUxXKsbYOq6OA/edit#gid=0) | Реестр источников; схема не распознана | — |
| [Актеры ](https://docs.google.com/spreadsheets/d/1nFM0n6MF39RjKnppVRSFSnE77eYExJgUxXKsbYOq6OA/edit#gid=1250790840) | Подбор; агрегаты Обзора и Аналитики | 2 |
| [Сценарист](https://docs.google.com/spreadsheets/d/1nFM0n6MF39RjKnppVRSFSnE77eYExJgUxXKsbYOq6OA/edit#gid=1620610731) | Реестр источников; схема не распознана | — |
| [Монтаж](https://docs.google.com/spreadsheets/d/1nFM0n6MF39RjKnppVRSFSnE77eYExJgUxXKsbYOq6OA/edit#gid=1934825397) | Реестр источников; схема не распознана | — |
| [Дизайер ](https://docs.google.com/spreadsheets/d/1nFM0n6MF39RjKnppVRSFSnE77eYExJgUxXKsbYOq6OA/edit#gid=776638160) | Реестр источников; схема не распознана | — |
| [Разработка сайтов](https://docs.google.com/spreadsheets/d/1nFM0n6MF39RjKnppVRSFSnE77eYExJgUxXKsbYOq6OA/edit#gid=985714497) | Реестр источников; схема не распознана | — |
| [AI креатор](https://docs.google.com/spreadsheets/d/1nFM0n6MF39RjKnppVRSFSnE77eYExJgUxXKsbYOq6OA/edit#gid=103523224) | Реестр источников; схема не распознана | — |

### 32. Сборщики мебели_WP

Происхождение: сообщение в группе «Оцифровка HR». Марьяна прислала ссылку 7 декабря, 23:12.

| Лист | Где используется | Строк подбора |
|---|---|---:|
| [Sheet1](https://docs.google.com/spreadsheets/d/1ctwQJ16ixdi96DwN4AmGtrqxenKeSzowpccR2RZsL9Y/edit#gid=0) | Пустой лист; реестр источников | — |
| [Сборщик мебели](https://docs.google.com/spreadsheets/d/1ctwQJ16ixdi96DwN4AmGtrqxenKeSzowpccR2RZsL9Y/edit#gid=625159832) | Подбор; агрегаты Обзора и Аналитики | 168 |

### 33. Employees Wall Panels

Таблица прочитана. Исходное сообщение со ссылкой отдельно не подтверждено.

| Лист | Где используется | Строк подбора |
|---|---|---:|
| [Main](https://docs.google.com/spreadsheets/d/1A3kr57Wfa8i2RMdPa9d__BFpUOVoB83vOsoKhBdyVHI/edit#gid=0) | Сотрудники; Документы; Обзор; Аналитика | — |
| [OUT OF SERVICE](https://docs.google.com/spreadsheets/d/1A3kr57Wfa8i2RMdPa9d__BFpUOVoB83vOsoKhBdyVHI/edit#gid=935098462) | Реестр источников; отдельно в рабочие списки не добавлен | — |
| [Vacation](https://docs.google.com/spreadsheets/d/1A3kr57Wfa8i2RMdPa9d__BFpUOVoB83vOsoKhBdyVHI/edit#gid=2019397340) | Реестр источников; отдельно в рабочие списки не добавлен | — |
| [Miami](https://docs.google.com/spreadsheets/d/1A3kr57Wfa8i2RMdPa9d__BFpUOVoB83vOsoKhBdyVHI/edit#gid=1365904261) | Реестр источников; отдельно в рабочие списки не добавлен | — |
| [Accounting for weekends](https://docs.google.com/spreadsheets/d/1A3kr57Wfa8i2RMdPa9d__BFpUOVoB83vOsoKhBdyVHI/edit#gid=1411738711) | Реестр источников; отдельно в рабочие списки не добавлен | — |
| [Копія аркуша 2026](https://docs.google.com/spreadsheets/d/1A3kr57Wfa8i2RMdPa9d__BFpUOVoB83vOsoKhBdyVHI/edit#gid=1731369708) | Реестр источников; отдельно в рабочие списки не добавлен | — |

### 34. Vacations - Report

Происхождение: [Ссылка из переписки](https://docs.google.com/spreadsheets/d/19DcFRUL3GAUknYj_FCtsgwopn1VTPTfBuaXcLarOydU/edit). Пользователь отдельно прислал эту ссылку в текущем обсуждении HR.

| Лист | Где используется | Строк подбора |
|---|---|---:|
| [2026](https://docs.google.com/spreadsheets/d/19DcFRUL3GAUknYj_FCtsgwopn1VTPTfBuaXcLarOydU/edit#gid=1543304444) | Отпуска и отсутствие; Обзор; Аналитика | — |
| [Helper](https://docs.google.com/spreadsheets/d/19DcFRUL3GAUknYj_FCtsgwopn1VTPTfBuaXcLarOydU/edit#gid=999111) | Служебный лист; реестр источников | — |

## Как проверять привязки в интерфейсе

На странице следует открыть «Источники»: книга → конкретный лист → Google Sheets. В карточке записи ссылка на источник должна открывать её исходный лист и строку. Для проверки полноты используйте «Настройки»: список источников шире рабочих таблиц, поскольку включает архивы, служебные и ещё не распознанные листы.

Техническое основание карты: `hr_preview_sources.py`, `hr_preview_sync.py`, локальные `manifest.json`, `raw.json`, `snapshot.json`; повторное чтение списка папки и metadata ярлыка через Google Drive; просмотр сообщений и подписей в группе «Оцифровка HR». Персональные записи в этот документ не включены.
