# Offline recovery of encrypted Storage objects

Use a trusted, offline machine with Node.js 22 or newer. This tool has no network calls or package dependencies. It verifies or extracts Storage file bytes and their original paths. Restore the database, access policies and identities separately.

1. Download the encrypted numbered files into a folder named exactly like the archive bucket. Keep each filename unchanged.
2. Retrieve the corresponding key from the authorized recovery vault. Place its 64 hex characters in a protected file outside the archive and repository on an encrypted volume. Do not paste it into chat, command arguments or shell history.
3. Use the SHA-256 receipt saved at backup time. The receipt hashes the concatenation of the lowercase hexadecimal ciphertext hashes in file number order. Keep a trusted copy separately from the archive.
4. Verify without extracting. Substitute your folder, key file path and receipt in this example.

```sh
node scripts/restore-storage.mjs ./archive-folder /secure/key-file "$RECEIPT"
```

5. To extract into a new private directory, append the directory path.

```sh
node scripts/restore-storage.mjs ./archive-folder /secure/key-file "$RECEIPT" ./recovered
```

Compare the file and byte counts with the receipt. Existing directories and files are never overwritten. Keep extracted data private. If disk access fails during extraction, use a new directory after correcting the issue. Verify in an isolated environment before any production recovery.

Each file starts with a 12-byte IV followed by AES-256-GCM ciphertext and a 16-byte authentication tag. Additional authenticated data is the UTF-8 archive bucket name, a slash and the numbered filename. The plaintext contains a four-byte big-endian JSON header length, the UTF-8 header, then the original file. The header binds the original bucket, path, content type, size and SHA-256. The archive does not contain the key.
