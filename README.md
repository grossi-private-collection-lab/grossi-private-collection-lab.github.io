# Grossi Lab

A proof-of-concept test tool for three questions. Can an installed web app on an iPhone reliably export, save, re-open,
verify and restore large photograph archives? Can it import a prepared package of photographs safely? And when the same
photograph is changed on two devices, is nothing lost?

It is a separate tool at a separate address. It is not the Grossi Private Collection app and shares nothing with it:
its own database (`grossi-lab`), its own offline cache (`grossi-lab-…`), its own icon and name.

- It uses **invented images only**, which it draws itself. It contains no collection, no workbook and no real photographs.
- It makes **no network requests** other than loading its own files. Its security policy blocks every outside connection.
- Results it records are timings and outcomes. If you try your own pictures in the picker tests, only their type, size and
  dimensions are recorded: never the image, never the file name.

## What it tests

| Step | What happens |
| --- | --- |
| This device | What the browser supports; storage reported |
| Quick automatic checks | The whole cycle on about 20 MB: store, archive, self-check, damaged copies, restore, simulated failures |
| Test library | Fills the device with invented photographs (100 MB to 1 GB) |
| Prepare, save, verify | Builds an archive; hands it to the system; reads a saved copy back and checks every file |
| Restore | Adds what is missing from an archive; never overwrites, reactivates or deletes |
| Damaged archives | Five deliberately defective copies, each of which must be refused |
| Pictures | Camera, photo library and Files: reduced to 2,048 pixels, camera data and location removed, one standard sRGB colour profile, then read again to confirm nothing else is inside |
| Fit or Fill | How a photograph appears in a list, on a detail screen and full screen. Adjust photo: pinch, drag and quarter turns choose what the small picture shows; full screen always opens the whole photograph. Whether the choice survives backup, restore, upgrades and a new workbook |
| Photograph packages | Importing invented packages: previews, duplicates, uncertain and wrong matches, interruption, a replaced workbook, reassignment and removal |
| Changed on two devices | The same photograph changed differently on two devices: both versions kept, nothing overwritten, one decision each |
| Simulated failures | Storage running out; an interrupted restore; a database upgrade. Reported as simulated |
| Long-running | A seven-day storage persistence marker; data surviving an app update |

## Archive format

An ordinary ZIP (files stored, not compressed): `README.txt`, `index.json`, `index.csv`, `ledger.json`, photographs under
`photos/`, `pre-edit/`, `unmatched/`, `archived/`, `removed/` and `conflicts/`, and `END.json` written last. Every file has a
SHA-256 checksum in the index, and every record a fingerprint of its own and the list of versions it came from.

## Automated tests

```
pip install playwright selenium pillow
python3 tests/test_lab.py                        # Chrome, with a 100 MB library
python3 tests/test_lab.py --sizes 100,250,500,1000 --import-sizes 100,250,490
xvfb-run -a python3 tests/test_lab.py --webkit   # WebKit engine on a computer
xvfb-run -a python3 tests/test_webkit_window.py  # WebKit engine, ordinary window that keeps picture files as an iPhone does
```

These run on a computer. They are not iPhone or Mac results and are never reported as such.
