# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.1.3] - 2026-12-22

### Fixed
- Subscriptions: Implement `?since` delta tracking with soft-deletes and migration backfill to prevent duplicate feeds and sync loops (#3, @andriykohut).
- Subscriptions: Reject empty, malformed, and missing-key `PUT` payloads with HTTP 400 to prevent accidental subscription wipes.
  
### Changed
- Build: Pin Bun version to `1.3.14` across Dockerfile, CI, and `package.json`.

## [1.1.2] - 2026-09-29

### Fixed
- Docker: Fix Alpine container startup failure (`__pthread_key_create: symbol not found`).

## [1.1.1] - 2026-08-30

### Changed
- CLI: Simplified `users get-settings` output to return only effective settings.
- Docs: Improved user settings documentation with clean markdown precedence table.

## [1.1.0] - 2026-08-30

### Added
- User settings system with global `DEFAULT_USER_SETTINGS` and CLI management.
- Episode action mapping (`action_map_delete`) for cross-device inbox sync.

### Fixed
- Format episode action timestamps as ISO-8601 strings for AntennaPod.

## [1.0.2] - 2026-08-10

### Changed
- Auto-migrate legacy Argon2id password hashes to Bcrypt on login.

## [1.0.1] - 2026-08-06

### Performance
- Reduced RAM usage under load from 80 MB to 15 MB.
- Switched default password hashing from Argon2id to Bcrypt.
- Added in-memory Basic Auth cache and pre-compiled SQLite statements.
- Added periodic background garbage collection.

## [1.0.0] - 2026-07-30

### Added
- Initial release of gPodder API v2 podcast sync server.
- Support for subscriptions, episode actions, CLI, and SQLite WAL.

[1.1.3]: https://github.com/podhound/podhound/compare/v1.1.2...v1.1.3
[1.1.2]: https://github.com/podhound/podhound/compare/v1.1.1...v1.1.2
[1.1.1]: https://github.com/podhound/podhound/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/podhound/podhound/compare/v1.0.2...v1.1.0
[1.0.2]: https://github.com/podhound/podhound/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/podhound/podhound/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/podhound/podhound/releases/tag/v1.0.0
