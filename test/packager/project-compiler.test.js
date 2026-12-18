import {test, mock} from 'node:test';
import assert from 'node:assert/strict';
import {getScaffoldingURL} from '../../src/packager/load-scaffolding.js';

mock.module('../../src/packager/load-scaffolding.js', {
  namedExports: {getScaffoldingURL, loadScaffolding: mock.fn()}
});
const {default: ProjectCompiler} = await import('../../src/packager/project-compiler.js');

for (const [platform, expected] of [
  [undefined, 'https://packager.turbowarp.org/scaffolding/scaffolding-min.js'],
  ['NitroBolt', 'https://packager.nitrobolt.org/scaffolding/scaffolding-min.js'],
  ['Other', 'https://packager.turbowarp.org/scaffolding/scaffolding-min.js']
]) {
  test(`selects scaffolding for ${platform}`, () => {
    assert.equal(getScaffoldingURL(platform && {name: platform}), expected);
  });
}

test('shares compiled custom blocks between scripts', async () => {
  const sharedA = function shared (thread) { return thread; };
  const sharedB = function shared (thread) { return thread; };
  const unique = function unique (thread) { return thread; };
  const results = {};
  const target = {
    isStage: true,
    getName: () => 'Stage',
    blocks: {
      _cache: {
        compiledScripts: {
          first: {success: true, value: {
            startingFunction: function first (thread) {
              return function* () {
                thread.steps.push('before yield');
                yield;
                thread.steps.push('after yield');
              };
            },
            procedures: {shared: sharedA, unique},
            executableHat: false,
            yields: true
          }},
          second: {success: true, value: {
            startingFunction: function second (thread) {
              return function () { thread.steps.push('synchronous'); };
            },
            procedures: {shared: sharedB},
            executableHat: false,
            yields: false
          }}
        }
      },
      getBlock: () => true,
      cacheCompileResult: (id, result) => {
        results[id] = result;
      }
    }
  };
  const listeners = {};
  const compile = mock.fn(function () {
    return new Function(`return ${this.createScriptFactory()}`)();
  });
  const vm = {
    runtime: {
      precompile: () => {},
      allScriptsDo: callback => {
        callback('first', target);
        callback('second', target);
      },
      targets: [target],
      on: (event, callback) => {
        listeners[event] = callback;
      }
    },
    extensionManager: {loadExtensionIdSync: () => {}},
    exports: {these_broke_before_and_will_break_again: () => ({JSGenerator: {prototype: {compile}}})}
  };
  const projectCompiler = new ProjectCompiler({meta: {}, extensions: []});
  const previousScaffolding = globalThis.Scaffolding;
  globalThis.Scaffolding = {Scaffolding: class {
    constructor () {
      this.vm = vm;
    }
    setup () {}
    setExtensionSecurityManager () {}
    async loadProject () {}
  }};

  try {
    await projectCompiler.compileScripts();
    new Function('vm', projectCompiler.getScript())(vm);
    assert.equal(compile.mock.callCount(), 0);
    listeners.RUNTIME_STARTED();

    assert.equal(projectCompiler.procedures.length, 2);
    assert.equal(compile.mock.callCount(), 4);
    assert.equal(results.first.procedures.shared, results.second.procedures.shared);
    assert.notEqual(results.first.procedures.unique, results.first.procedures.shared);
    // Match the runtime's dispatch: generator scripts must be advanced to run their bodies.
    const thread = {steps: []};
    assert.equal(results.first.yields, true);
    assert.equal(results.second.yields, false);
    const start = result => {
      const entry = result.startingFunction(thread);
      return result.yields ? entry() : entry;
    };
    const generator = start(results.first);
    generator.next();
    assert.deepEqual(thread.steps, ['before yield']);
    generator.next();
    start(results.second)();
    assert.deepEqual(thread.steps, ['before yield', 'after yield', 'synchronous']);
  } finally {
    globalThis.Scaffolding = previousScaffolding;
  }
});

test('skips scripts without a compile result and propagates compilation errors', async () => {
  const error = new Error('compile failed');
  const target = {
    blocks: {_cache: {compiledScripts: {failed: {success: false, value: error}}}}
  };
  const vm = {
    runtime: {
      precompile: mock.fn(),
      allScriptsDo: callback => {
        callback('missing', target);
        callback('failed', target);
      }
    }
  };
  const compiler = new ProjectCompiler({meta: {}, extensions: []});
  const previousScaffolding = globalThis.Scaffolding;
  globalThis.Scaffolding = {Scaffolding: class {
    constructor () {
      this.vm = vm;
    }
    setup () {}
    setExtensionSecurityManager () {}
    async loadProject () {}
  }};

  try {
    await assert.rejects(compiler.compileScripts(), value => value === error);
    assert.equal(vm.runtime.precompile.mock.callCount(), 1);
    assert.deepEqual(compiler.scripts, []);
    assert.deepEqual(compiler.procedures, []);
  } finally {
    globalThis.Scaffolding = previousScaffolding;
  }
});

test('restores scripts to the matching target after extensions load', () => {
  const compiler = new ProjectCompiler({extensions: ['example']});
  compiler.scripts = [{
    targetName: 'Same name',
    isStage: false,
    topBlockId: 'hat',
    startingFunction: 'function start () {}',
    procedures: '{}',
    executableHat: true,
    yields: true
  }];
  const stageCache = mock.fn();
  const spriteCache = mock.fn();
  const targets = [
    {isStage: true, getName: () => 'Same name', blocks: {getBlock: () => true, cacheCompileResult: stageCache}},
    {isStage: false, getName: () => 'Same name', blocks: {getBlock: () => true, cacheCompileResult: spriteCache}}
  ];
  const listeners = {};
  let extensionsLoaded = false;
  const compile = mock.fn(function () {
    assert.equal(extensionsLoaded, true);
    return new Function(`return ${this.createScriptFactory()}`)();
  });
  const vm = {
    runtime: {
      targets,
      on: (event, callback) => {
        listeners[event] = callback;
      }
    },
    extensionManager: {loadExtensionIdSync: id => {
      assert.equal(id, 'example');
      extensionsLoaded = true;
    }},
    exports: {these_broke_before_and_will_break_again: () => ({JSGenerator: {prototype: {compile}}})}
  };

  new Function('vm', compiler.getScript())(vm);
  assert.equal(spriteCache.mock.callCount(), 0);
  listeners.RUNTIME_STARTED();
  assert.equal(stageCache.mock.callCount(), 0);
  assert.equal(spriteCache.mock.callCount(), 1);
  const [blockId, result] = spriteCache.mock.calls[0].arguments;
  assert.equal(blockId, 'hat');
  assert.equal(typeof result.startingFunction, 'function');
  assert.deepEqual({...result, startingFunction: null}, {
    startingFunction: null,
    procedures: {},
    executableHat: true,
    yields: true
  });
});
