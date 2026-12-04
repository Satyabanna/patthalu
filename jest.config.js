/** @type {import('jest').Config} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/tests'],
  // UI modules import the engine as @engine/...
  moduleNameMapper: { '^@engine/(.*)$': '<rootDir>/src/$1' },
};
