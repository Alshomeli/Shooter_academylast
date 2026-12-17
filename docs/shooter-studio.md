# Shooter Studio: first editor release

Manager → Website content → Shooter Studio. The pane shows a responsive, bilingual section map. Select About or Training programs to edit the displayed text directly and save it as a private draft. News, gallery and contact jump into their existing editors. Training and guidance stays read-only; the section map is a draft preview, not a replica of the published homepage. Existing preview-before-publish controls remain unchanged.

Unpublished non-contact entries can be moved into Draft trash and restored. This retains the record, revisions and assets. A current public snapshot and the shared contact/homepage draft are protected. Restore does not publish. Archive is optimistic and concurrent operations retain the database version check.

JPEG, PNG and WebP can be previewed before upload; JPEG can be center-cropped to square or wide and large JPEGs can be resized if the result is smaller. The editor accepts MP4 clips up to 45 seconds and 20 MiB; duration must be readable in the browser. The duration rule is client-side, not a new storage policy. Existing media are untouched. Retain existing consent rules for any publicly displayed images of children.

Apply `20261217213000_archive_academy_content_drafts.sql` in Shooter test before rolling out the interface there. Verify the manager flow and that non-managers cannot read draft trash or change archive state. Do not apply to production until separately approved.
