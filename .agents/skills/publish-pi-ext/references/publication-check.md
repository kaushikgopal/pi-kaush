# Publication watch and registry poll

Run this from the publishing repository after the release command completes.
The calling prompt supplies `PACKAGE` and `REGISTRY_PACKAGE`.

1. Read the new version from `extensions/$PACKAGE/package.json` and store it as
   `NEW_VERSION`.
2. Watch the latest GitHub Actions publish run until it succeeds:

   ```bash
   RUN_ID=$(gh run list --workflow=publish.yml --limit 1 --json databaseId --jq '.[0].databaseId')
   gh run watch "$RUN_ID"
   ```

3. Poll npm until the registry reports `NEW_VERSION`:

   ```bash
   npm view "$REGISTRY_PACKAGE" version
   ```

   Stop polling once the returned version equals `NEW_VERSION`. Report the
   published version.
