const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const https = require('node:https');
const path = require('node:path');

const GALLERY = 'https://community.openhab.org/tags/c/apps-services/habpanel/widgetgallery.json';
const TOPIC = 'https://community.openhab.org/t/42.json';

/** Answers of the openHAB community. A URL that is not listed here fails with a connection error */
const ANSWERS = {
    [GALLERY]: { body: { topic_list: { topics: [{ id: 1, title: 'One', image_url: '/1.png', like_count: 2, views: 3, post_count: 4, created_at: '2020-01-01' }], more_topics_url: '/more' } } },
    [`${GALLERY}?page=1`]: { body: { topic_list: { topics: [{ id: 2, title: 'Two' }], more_topics_url: '/more' } } },
    [`${GALLERY}?page=2`]: { body: { topic_list: { topics: [{ id: 3, title: 'Three' }] } } },
    [TOPIC]: {
        body: {
            id: 42,
            title: 'Widget',
            created_at: '2020-01-02',
            like_count: 5,
            views: 6,
            posts_count: 7,
            details: { created_by: { username: 'user', avatar_template: '/avatar.png' } },
            post_stream: {
                posts: [
                    {
                        cooked: '<p>text</p>',
                        display_username: 'User',
                        link_counts: [
                            { url: 'https://github.com/owner/repo/tree/master/widget' },
                            { url: '//cdn.example.com/a.json' },
                            { url: 'https://example.com/offline.json' },
                            { url: 'https://example.com/other.json' },
                            { url: 'https://example.com/index.html' },
                        ],
                    },
                ],
            },
        },
    },
    // e.g. an error page instead of the JSON
    'https://community.openhab.org/t/43.json': { text: '<html>Too many requests</html>' },
    'https://cdn.example.com/a.json': { headers: { 'content-disposition': 'attachment; filename="[clock.widget.json]"' } },
    'https://example.com/other.json': { headers: {} },
};

function fakeGet(url, callback) {
    const request = new EventEmitter();
    setImmediate(() => {
        const answer = ANSWERS[url];
        if (!answer) {
            request.emit('error', new Error(`offline: ${url}`));
            return;
        }
        const response = new EventEmitter();
        response.headers = answer.headers || {};
        callback(response);
        const text = answer.text || (answer.body && JSON.stringify(answer.body));
        if (text) {
            // the body arrives in several chunks
            response.emit('data', text.substring(0, 20));
            response.emit('data', text.substring(20));
        }
        response.emit('end');
    });
    return request;
}

describe('Web extension', () => {
    const originalGet = https.get;
    const errors = [];
    let route;
    let handler;

    const request = url =>
        new Promise(resolve => {
            const headers = {};
            const res = {
                setHeader: (name, value) => (headers[name] = value),
                end: text => resolve({ headers, statusCode: res.statusCode, body: JSON.parse(text) }),
            };
            handler({ url }, res);
        });

    before(() => {
        https.get = fakeGet;
        // load it as the web adapter does
        const { common } = require('../io-package.json');
        const HabpanelAPI = require(path.join(__dirname, '..', common.webExtension));
        const log = { info: () => {}, debug: () => {}, error: text => errors.push(text) };
        const app = {
            use: (path, callback) => {
                route = path;
                handler = callback;
            },
        };
        new HabpanelAPI({}, { secure: false, port: 8082 }, { log }, null, app);
    });

    after(() => {
        https.get = originalGet;
    });

    it('registers the route', () => assert.equal(route, '/rest/habpanel/'));

    it('sends the topics of all pages as one list', async () => {
        const { headers, statusCode, body } = await request('/gallery/community/widgets');
        assert.equal(statusCode, 200);
        assert.equal(headers['Content-Type'], 'application/json; charset=utf-8');
        assert.equal(headers['Access-Control-Allow-Origin'], '*');
        assert.deepEqual(body, [
            { id: 1, title: 'One', imageUrl: '/1.png', likes: 2, views: 3, posts: 4, createdDate: '2020-01-01' },
            { id: 2, title: 'Two' },
            { id: 3, title: 'Three' },
        ]);
    });

    it('sends the details of a topic with its widgets, even if one link is offline', async () => {
        const { body } = await request('/gallery/community/widgets/42');
        assert.deepEqual(body, {
            id: 42,
            title: 'Widget',
            description: '<p>text</p>',
            author: 'user',
            authorName: 'User',
            authorAvatarUrl: 'https://community.openhab.org/avatar.png',
            createdDate: '2020-01-02',
            likes: 5,
            views: 6,
            posts: 7,
            widgets: [{ sourceUrl: 'https://cdn.example.com/a.json', id: '[clock' }],
            githubLink: 'https://github.com/owner/repo',
        });
        assert.equal(errors.length, 1);
        assert.ok(errors[0].includes('offline'));
    });

    it('answers with an error if the community is offline', async () => {
        const { statusCode, body } = await request('/gallery/community/widgets/1');
        assert.equal(statusCode, 502);
        assert.ok(body.error.message.includes('offline'));
    });

    it('answers with an error if the community does not send JSON', async () => {
        const { statusCode, body } = await request('/gallery/community/widgets/43');
        assert.equal(statusCode, 502);
        assert.ok(body.error.message.includes('https://community.openhab.org/t/43.json'));
    });
});
