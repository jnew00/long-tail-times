# Changelog
All notable changes to this project will be documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]
### Added
- Token image strips on the front page: each story's first images, checked by Claude, stored by hash.
- Search: a word's count in token names on each published day, from word counts saved at publish.

### Changed
- The paper stopped publishing with No. 21, 23 December 2026. The site stays up as an archive, and Collect is closed.
- Pages, edition data and token images are kept in the edge cache; a warm Worker keeps the last edition bodies it read.
- Fonts are cached for a year, and the stylesheet for an hour with the deployed version in its URL.
- The collector polls new pools every 30 minutes instead of every 10, for about a third fewer calls.
- Edition bodies are stored on one line from the next edition.
- A free-copy reservation whose transaction expired unsent, or failed, stops counting against the day; it still counts against its requester.
- Collect counts a requester by IPv6 /64, hands out reader-paid copies when the paper's wallet is low, and allows 10 RPC lookups a minute.

### Fixed
- The content security policy sends `object-src`, `base-uri`, `form-action` and `frame-ancestors`, which a comment had cut off.

### Security
- Token images are fetched only from CoinGecko's image hosts, without following redirects, and reading stops at 2 MB.

## [0.1.0] - 2026-12-05
### Added
- Initial release.
