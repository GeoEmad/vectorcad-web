# Test fixtures

These four `.dwg` files are AutoCAD-written example drawings published by the
**LibreDWG** project as part of its own test data
(https://github.com/LibreDWG/libredwg/tree/master/test/test-data), one per format
family: R2000, R2004, R2013, R2018. They are GPL-3.0, like the reader that opens
them, and they contain no client work.

They exist only so `npm test` can prove the DWG reader still opens each format.
Nothing here is used by the app at runtime, and no drawing from a user is ever
committed.
