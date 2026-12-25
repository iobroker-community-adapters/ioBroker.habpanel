/*!
 * ioBroker build tasks:
 * - web extension:  src/lib/*.ts => build/lib/*.js
 * - AngularJS app:  src/ and bower_components/ => www/
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { collectFiles, copyFiles, deleteFoldersRecursive } from '@iobroker/build-tools';
import CleanCSS from 'clean-css';
import { compileString } from 'sass';
import { minify } from 'uglify-js';

const BOWER = 'bower_components';
const D3_TIMELINE = `${BOWER}/d3-timeline/src/d3-timeline.js`;

/** Files of www/vendor/vendor.js. The order is important */
const VENDOR_JS = [
    `${BOWER}/angular/angular.min.js`,
    `${BOWER}/angular-route/angular-route.min.js`,
    `${BOWER}/angular-touch/angular-touch.min.js`,
    `${BOWER}/d3/d3.min.js`,
    `${BOWER}/sprintf/dist/sprintf.min.js`,
    `${BOWER}/angular-gridster/dist/angular-gridster.min.js`,
    `${BOWER}/angular-bootstrap/ui-bootstrap-tpls.min.js`,
    `${BOWER}/angular-sanitize/angular-sanitize.min.js`,
    `${BOWER}/angular-translate/angular-translate.min.js`,
    `${BOWER}/angular-translate-loader-partial/angular-translate-loader-partial.min.js`,
    `${BOWER}/angular-fullscreen/src/angular-fullscreen.js`,
    `${BOWER}/sprintf/dist/angular-sprintf.min.js`,
    `${BOWER}/angular-prompt/dist/angular-prompt.min.js`,
    `${BOWER}/angular-local-storage/dist/angular-local-storage.min.js`,
    `${BOWER}/angular-ui-codemirror/ui-codemirror.min.js`,
    `${BOWER}/angularjs-slider/dist/rzslider.min.js`,
    `${BOWER}/angular-clipboard/angular-clipboard.js`,
    `${BOWER}/ng-knob/dist/ng-knob.min.js`,
    `${BOWER}/inobounce/inobounce.min.js`,
    `${BOWER}/oclazyload/dist/ocLazyLoad.min.js`,
    `${BOWER}/angular-ui-clock/dist/angular-clock.min.js`,
    `${BOWER}/angular-ui-select/dist/select.min.js`,
    `${BOWER}/angular-dynamic-locale/dist/tmhDynamicLocale.min.js`,
    'node_modules/angular-file-saver/dist/angular-file-saver.bundle.min.js',
    `${BOWER}/snapjs/snap.min.js`,
    `${BOWER}/angular-snap/angular-snap.min.js`,
    `${BOWER}/event-source-polyfill/src/eventsource.min.js`,
    D3_TIMELINE,
    `${BOWER}/aCKolor/dist/js/aCKolor.min.js`,
    'node_modules/n3-charts/build/LineChart.min.js',
    'src/vendor/angular-web-colorpicker.js',
    'src/vendor/conn.js',
    'src/vendor/global.js',
];

/** Scripts of CodeMirror (target in www/vendor/cm => source). They are loaded only by the widget designer */
const CODEMIRROR_JS: Record<string, string> = {
    'lib/codemirror.js': 'lib/codemirror.js',
    'addon/fold/xml-fold.js': 'addon/fold/xml-fold.js',
    'addon/mode/overlay.js': 'addon/mode/overlay.js',
    'addon/edit/matchbrackets.js': 'addon/edit/matchbrackets.js',
    'addon/edit/matchtags.js': 'addon/edit/matchtags.js',
    'addon/edit/closebrackets.js': 'addon/edit/closebrackets.js',
    'addon/edit/closetag.js': 'addon/edit/closetag.js',
    'addon/edit/xml.js': 'mode/xml/xml.js',
    'mode/xml/xml.js': 'mode/xml/xml.js',
    'mode/javascript/javascript.js': 'mode/javascript/javascript.js',
};

function write(file: string, content: string): void {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
}

function uglify(file: string): string {
    const result = minify(readFileSync(file, 'utf8'));
    if (result.error) {
        throw new Error(`Cannot minify ${file}: ${result.error.message}`);
    }
    return result.code;
}

// Sass does not know wildcards in `@import`, so replace such a line with one import per file
function expandImports(file: string): string {
    return readFileSync(file, 'utf8').replace(/^@import\s+["']([^"']*\*[^"']*)["'];/gm, (_line, pattern: string) =>
        collectFiles(join(dirname(file), pattern))
            .map(({ base, name }) => `${base}/${name}`)
            .sort((a, b) => a.localeCompare(b, 'en'))
            .map(path => `@import "${relative(dirname(file), path).replaceAll('\\', '/')}";`)
            .join('\n'),
    );
}

function buildScss(file: string, target: string): void {
    const { css } = compileString(expandImports(file), {
        url: pathToFileURL(file),
        // bootstrap-sass 3 is not developed anymore and causes all of them. It cannot be compiled with sass 2
        silenceDeprecations: ['import', 'global-builtin', 'color-functions', 'slash-div', 'if-function'],
    });
    const result = new CleanCSS({ compatibility: { properties: { merging: false } } }).minify(css);
    if (result.errors.length) {
        throw new Error(`Cannot minify ${file}: ${result.errors.join(', ')}`);
    }
    write(target, result.styles);
}

/** Web extension: src/lib/*.ts => build/lib/*.js */
function buildBackend(): void {
    deleteFoldersRecursive('build');
    execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.build.json'], {
        stdio: 'inherit',
    });
}

/** AngularJS app: src/ => www/ */
function buildWww(): void {
    if (!existsSync(BOWER)) {
        throw new Error('No Bower files found: please execute "npm run bower"');
    }
    deleteFoldersRecursive('www');

    for (const { base, name } of collectFiles(['src/assets/styles/themes/**/*.scss'])) {
        if (!basename(name).startsWith('_')) {
            buildScss(`${base}/${name}`, `www/assets/styles/themes/${name.replace(/\.scss$/, '.min.css')}`);
        }
    }
    buildScss('src/vendor/styles.scss', 'www/vendor/styles.min.css');

    write(
        'www/vendor/vendor.js',
        VENDOR_JS.map(file => (file === D3_TIMELINE ? uglify(file) : readFileSync(file, 'utf8'))).join('\n'),
    );

    for (const [target, source] of Object.entries(CODEMIRROR_JS)) {
        write(`www/vendor/cm/${target}`, uglify(`${BOWER}/codemirror/${source}`));
    }
    copyFiles([`${BOWER}/codemirror/lib/codemirror.css`], 'www/vendor/cm/lib');
    copyFiles([`${BOWER}/codemirror/theme/rubyblue.css`], 'www/vendor/cm/theme');

    copyFiles([`${BOWER}/bootstrap-sass/assets/fonts/*/**`], 'www/fonts');
    copyFiles([`${BOWER}/roboto-fontface/fonts/*/Roboto-Regular.*`], 'www/fonts');

    copyFiles(['src/app/**/*.*', '!src/app/**/*.scss', '!src/app/**/openhab.service.js'], 'www/app');
    copyFiles(['src/assets/**/*.*', '!src/assets/**/*.scss'], 'www/assets');
    copyFiles(['src/fonts/**/*.*'], 'www/fonts');
    copyFiles(['src/vendor/i18n/*.js'], 'www/vendor/i18n');
    copyFiles(['src/*.*'], 'www');
}

if (process.argv.includes('--backend')) {
    buildBackend();
} else if (process.argv.includes('--www')) {
    buildWww();
} else {
    buildBackend();
    buildWww();
}
