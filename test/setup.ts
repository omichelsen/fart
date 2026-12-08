// Setup for the node (unit) project. The speed-test code reads
// `performance` only through an injected clock in tests, and the
// history store touches IndexedDB only inside its functions, so no
// globals need stubbing here.
