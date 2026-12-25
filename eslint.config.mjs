import config from '@iobroker/eslint-config';

export default [
    ...config,
    {
        ignores: [
            'build/**/*',
            'www/**/*',
            'admin/**/*',
            'test/**/*',
            'node_modules/**/*',
            'bower_components/**/*',
            '*.config.mjs',
            // The AngularJS app: ES5, CRLF, never formatted with prettier. Linting it emits
            // so many findings that the stylish formatter dies on its own output. Bringing it
            // under the shared config is its own task.
            'src/app/**/*',
            'src/assets/**/*',
            'src/vendor/**/*',
            'src/*.js',
        ],
    },
];
