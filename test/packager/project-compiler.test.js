import ProjectCompiler from '../../src/packager/project-compiler';
import {getScaffoldingURL} from '../../src/packager/load-scaffolding';

jest.mock('../../src/packager/load-scaffolding', () => ({
  ...jest.requireActual('../../src/packager/load-scaffolding'),
  loadScaffolding: jest.fn()
}));

test.each([
  [undefined, 'https://packager.turbowarp.org/scaffolding/scaffolding-min.js'],
  ['NitroBolt', 'https://packager.nitrobolt.org/scaffolding/scaffolding-min.js'],
  ['Other', 'https://packager.turbowarp.org/scaffolding/scaffolding-min.js']
])('selects scaffolding for %s', (platform, expected) => {
  expect(getScaffoldingURL(platform && {name: platform})).toBe(expected);
});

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
  const compile = jest.fn(function () {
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
    expect(compile).not.toHaveBeenCalled();
    listeners.RUNTIME_STARTED();

    expect(projectCompiler.procedures).toHaveLength(2);
    expect(compile).toHaveBeenCalledTimes(4);
    expect(results.first.procedures.shared).toBe(results.second.procedures.shared);
    expect(results.first.procedures.unique).not.toBe(results.first.procedures.shared);
    // Match the runtime's dispatch: generator scripts must be advanced to run their bodies.
    const thread = {steps: []};
    expect(results.first.yields).toBe(true);
    expect(results.second.yields).toBe(false);
    const start = result => {
      const entry = result.startingFunction(thread);
      return result.yields ? entry() : entry;
    };
    const generator = start(results.first);
    generator.next();
    expect(thread.steps).toEqual(['before yield']);
    generator.next();
    start(results.second)();
    expect(thread.steps).toEqual(['before yield', 'after yield', 'synchronous']);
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
      precompile: jest.fn(),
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
    await expect(compiler.compileScripts()).rejects.toBe(error);
    expect(vm.runtime.precompile).toHaveBeenCalledTimes(1);
    expect(compiler.scripts).toEqual([]);
    expect(compiler.procedures).toEqual([]);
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
  const stageCache = jest.fn();
  const spriteCache = jest.fn();
  const targets = [
    {isStage: true, getName: () => 'Same name', blocks: {getBlock: () => true, cacheCompileResult: stageCache}},
    {isStage: false, getName: () => 'Same name', blocks: {getBlock: () => true, cacheCompileResult: spriteCache}}
  ];
  const listeners = {};
  let extensionsLoaded = false;
  const compile = jest.fn(function () {
    expect(extensionsLoaded).toBe(true);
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
      expect(id).toBe('example');
      extensionsLoaded = true;
    }},
    exports: {these_broke_before_and_will_break_again: () => ({JSGenerator: {prototype: {compile}}})}
  };

  new Function('vm', compiler.getScript())(vm);
  expect(spriteCache).not.toHaveBeenCalled();
  listeners.RUNTIME_STARTED();
  expect(stageCache).not.toHaveBeenCalled();
  expect(spriteCache).toHaveBeenCalledWith('hat', {
    startingFunction: expect.any(Function),
    procedures: {},
    executableHat: true,
    yields: true
  });
});
