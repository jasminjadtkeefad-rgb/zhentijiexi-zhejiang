import js from '@eslint/js';
import globals from 'globals';
export default [
  { ignores:['dist/**','node_modules/**','.cloud-mysql/**','private/**','backups/**','test-results/**'] },
  js.configs.recommended,
  { languageOptions:{globals:globals.node}, rules:{
    'no-empty':['error',{allowEmptyCatch:true}],
    'no-unused-vars':['error',{argsIgnorePattern:'^_',caughtErrors:'none',ignoreRestSiblings:true}]
  }},
  { files:['province-data.js','practice-setup.js','scripts/entrance.js','app.js','practice.js','practice-store.js','ink.js','icons.js','wordcard.js','word-marks.js','wordbook.js','account.js','learning.js','legacy-wordbook.js'],
    languageOptions:{globals:{
      ...globals.browser, Account:'readonly', Learning:'readonly', $:'readonly',
      $$:'readonly', hydrateIcons:'readonly', escapeHTML:'readonly', icon:'readonly'
    }},
    rules:{'no-redeclare':['error',{builtinGlobals:false}], 'no-unused-vars':['error',{vars:'local',argsIgnorePattern:'^_',caughtErrors:'none'}]}
  },
  { files:['icons.js','account.js','learning.js','legacy-wordbook.js'], languageOptions:{sourceType:'script'} },
  { files:['tests/browser.mjs','tests/practice-browser.mjs'], languageOptions:{globals:{...globals.browser,...globals.node}} }
];
