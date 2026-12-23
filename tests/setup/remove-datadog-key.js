// ABOUTME: Jest setup file that hides DD_API_KEY from the code under test.
// ABOUTME: Test Optimization reads the key before this runs, so test reporting still works.
'use strict';

delete process.env.DD_API_KEY;
