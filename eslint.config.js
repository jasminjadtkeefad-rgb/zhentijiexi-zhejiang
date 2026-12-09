import js from '@eslint/js';
import globals from 'globals';
export default [
  { ignores:['dist/**','node_modules/**','.cloud-mysql/**','private/**','backups/**','test-results/**'] },
  js.configs.recommended,
  { languageOptions:{globals:globals.node}, rules:{
    'no-empty':['error',{allowEmptyCatch:true}],
    'no-unused-vars':['error',{argsIgnorePattern:'^_',caughtErrors:'none',ignoreRestSiblings:true}]
  }},
  { files:['app.js','icons.js','wordcard.js','account.js','learning.js','legacy-wordbook.js'],
    languageOptions:{sourceType:'script',globals:{
      ...globals.browser, Account:'readonly', Learning:'readonly', Dictionary:'readonly', $:'readonly',
      $$:'readonly', hydrateIcons:'readonly', escapeHTML:'readonly', icon:'readonly'
    }},
    rules:{'no-redeclare':['error',{builtinGlobals:false}], 'no-unused-vars':['error',{vars:'local',argsIgnorePattern:'^_',caughtErrors:'none'}]}
  },
  { files:['tests/browser.mjs'], languageOptions:{globals:{...globals.browser,...globals.node}} }
];
