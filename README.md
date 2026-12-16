<p align="center"><img src="website/mark.png" width="84" height="84" alt=""></p>
<h1 align="center">Echo Player</h1>
<p align="center">Музыкальный плеер для iPhone, iPad, Windows и Linux</p>
<p align="center">
  <a href="https://echo-music-bart.roamingchime16.chatgpt.site">Послушать демо</a> ·
  <a href="#install">Скачать</a> ·
  <a href="#features">Возможности</a> ·
  <a href="#build">Собрать из исходников</a>
</p>
<p align="center">
  <a href="https://github.com/bartbimpson777-netizen/echo-music/actions/workflows/echo-player-ios.yml"><img src="https://github.com/bartbimpson777-netizen/echo-music/actions/workflows/echo-player-ios.yml/badge.svg" alt="Сборка iOS"></a>
  <a href="https://github.com/bartbimpson777-netizen/echo-music/actions/workflows/echo-player.yml"><img src="https://github.com/bartbimpson777-netizen/echo-music/actions/workflows/echo-player.yml/badge.svg" alt="Сборка Windows и Linux"></a>
</p>

![Главная Echo с рекомендациями и Орбитой](website/home.jpg)

<a id="install"></a>
## Скачать Echo

| Платформа | Файл | Установка |
| --- | --- | --- |
| iOS и iPadOS 16+ | [EchoPlayer.ipa](https://github.com/bartbimpson777-netizen/echo-music/releases/download/echo-player-ios-latest/EchoPlayer.ipa) | Последняя готовая сборка без подписи. Подпишите через AltStore или Sideloadly своим Apple ID. |
| Windows 0.7.1 | [Установщик EXE](https://github.com/bartbimpson777-netizen/echo-music/releases/download/echo-player-latest/Echo.Player.Setup.0.7.1.exe) | Запустите установщик и следуйте подсказкам. |
| Linux 0.7.1 | [AppImage](https://github.com/bartbimpson777-netizen/echo-music/releases/download/echo-player-latest/Echo.Player-0.7.1.AppImage) | Разрешите запуск файла как программы в свойствах. |

[Все сборки на GitHub](https://github.com/bartbimpson777-netizen/echo-music/releases) · [Сообщить об ошибке](https://github.com/bartbimpson777-netizen/echo-music/issues)

<a id="features"></a>
## Как слушать

**Начните с «Орбиты».** Выберите настроение или жанр в меню «Для меня». Над «Орбитой» появятся рекомендации с учётом вашей локальной истории. Для персональных станций нужен собственный аккаунт Яндекс Музыки. На ПК можно добавить файлы с диска.

**Откройте плеер.** Нажмите на трек в нижней панели. Выберите «Карточку», «Постер» или «Градиент». В «Постере» Echo показывает беззвучный клип из релиза Echo или видеошот Яндекс Музыки. Если подходящего видео нет, остаётся обложка. В настройках можно выключить клипы и изменить подсветку слов.

![Режим «Постер» в Echo Player](website/poster.jpg)

**Подстройте текст песни.** Если слова запаздывают, нажмите «Раньше». Если опережают музыку, нажмите «Позже». Шаг составляет 0,25 секунды. Echo запоминает поправку для каждой песни на устройстве. Нажмите на число между кнопками, чтобы сбросить поправку.

Echo ищет текст в LRCLIB, затем в lyrics.ovh. Если есть только время начала строк, плеер оценивает время каждого слова. Текст без временных меток можно читать вручную. Кнопка Genius открывает поиск по исполнителю и названию в браузере.

**Слушайте по порядку.** Echo заранее готовит следующую запись. Песни сменяют друг друга без автоматического наложения. На нестабильном соединении возможна пауза для загрузки. Режим DJ временно отключён.

**Поделитесь треком.** Найдите друга по @логину. После взаимного добавления откроется переписка, можно отправлять музыку и реакции. Показ текущего трека включается отдельно. Сообщение сразу появляется в чате, при сбое нажмите «Повторить».

## Для артистов

Нажмите на имя исполнителя в плеере. У совместной песни откроется список участников. Выберите одного, чтобы увидеть его релизы. Совместная песня появится у каждого из исполнителей. Для музыкантов из каталога Echo создаёт представление из доступных метаданных. У такой страницы нет прав на публикацию от имени музыканта.

![Последние релизы и популярные треки исполнителя](website/artist.jpg)

Администратор выдаёт роль артиста по @логину. В профиле откроется **Студия артиста**. Добавьте MP3 или M4A, обложку, описание и при желании MP4. Для аудио и видео лимит составляет 32 МБ на файл, для обложки — 6 МБ. Название, обложку и описание можно обновить после публикации. Загружайте только материалы, на которые у вас есть права.

<sub>На снимках настольного приложения показаны демонстрационные записи и оригинальные иллюстрации. Три музыкальных фрагмента на сайте созданы специально для демо.</sub>

<a id="build"></a>
## Сборка

**Windows и Linux** · Установите Node.js и npm. В проекте используется Electron.

```sh
git clone https://github.com/bartbimpson777-netizen/echo-music.git
cd echo-music/echo-player
npm install
npm start
```

Команда `npm run dist` создаст пакет для текущей системы. [Горячие клавиши и импорт плейлистов](echo-player/README.md).

**iPhone и iPad** · На Mac установите Xcode и XcodeGen. Из корня проекта выполните команды ниже и выберите свою команду разработчика в Signing & Capabilities.

```sh
cd echo-player-ios
xcodegen generate
open EchoPlayer.xcodeproj
```

**Сайт и API** · Страница, фотографии и демотреки находятся в [website](website). Команда `node website/build.mjs` собирает их вместе с [обработчиком API](echo-api/worker.mjs) в `site-build`. Для аккаунтов и загрузок нужны D1 и R2. [Настройка сервера и OAuth](echo-api/README.md).

**Тесты** · Из корня проекта на Node.js 24 выполните

```sh
node website/build.mjs
node --test echo-api/test.mjs echo-player/test/*.js qa/site.mjs
```

Для проверки чата на трёх размерах экрана используйте `python3 qa/chat.py` с установленными Playwright и Chromium. Проверка подставляет тестовые ответы и имитирует обрыв связи.

## Источники музыки

Echo — независимый проект. Подключение сторонних каталогов зависит от API, региона, подписки и настроек сервера. Импорт плейлиста переносит список композиций и сопоставляет треки с доступным каталогом. Доступ к полной записи определяет музыкальный сервис. Клиент Яндекс Музыки использует неофициальный API.
