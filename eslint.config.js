import securityRules from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: ['dist/**/*', 'node_modules/**/*', 'uploads/**/*', 'data/**/*'],
  },
  securityRules.configs['flat/recommended'],
];
