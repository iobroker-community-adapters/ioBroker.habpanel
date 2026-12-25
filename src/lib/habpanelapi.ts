import type { IncomingMessage, ServerResponse } from 'node:http';
import { get } from 'node:https';

const COMMUNITY_BASE_URL = 'https://community.openhab.org';
const COMMUNITY_GALLERY_URL = `${COMMUNITY_BASE_URL}/tags/c/apps-services/habpanel/widgetgallery.json`;
const COMMUNITY_TOPIC_URL = `${COMMUNITY_BASE_URL}/t/`;

const NAMESPACE = 'rest/habpanel';
const ROUTE_WIDGETS = '/gallery/community/widgets';

/** The part of the express application, that is used here */
interface WebApp {
    use(path: string, handler: (req: IncomingMessage & { url: string }, res: ServerResponse) => void): unknown;
}

/** Settings of the web server, e.g. `{ secure: settings.secure, port: settings.port }` */
interface WebSettings {
    secure?: boolean;
    port?: number | string;
}

/** Topic in the list of the openHAB community */
interface CommunityTopic {
    id: number;
    title: string;
    image_url: string | null;
    like_count: number;
    views: number;
    post_count?: number;
    created_at: string;
}

/** Answer of the openHAB community with a list of topics */
interface CommunityTopicList {
    topic_list: { topics: CommunityTopic[]; more_topics_url?: string };
}

/** Answer of the openHAB community with one topic */
interface CommunityTopicDetails {
    id: number;
    title: string;
    created_at: string;
    like_count: number;
    views: number;
    posts_count: number;
    details: { created_by: { username: string; avatar_template: string } };
    post_stream: {
        posts: { cooked: string; display_username: string; link_counts?: { url: string }[] | null }[];
    };
}

/** Widget details in the format, that the widget gallery expects */
interface GalleryItem {
    id: number;
    title: string;
    description: string;
    author: string;
    authorName: string;
    authorAvatarUrl: string;
    createdDate: string;
    likes: number;
    views: number;
    posts: number;
    widgets: { sourceUrl: string; id: string }[];
    githubLink?: string;
}

/**
 * Web extension: it is loaded by the web adapter and offers the widget gallery of the openHAB community
 * under `/rest/habpanel/`
 */
class HabpanelAPI {
    private readonly adapter: ioBroker.Adapter;

    /**
     * @param _server http or https node.js object
     * @param webSettings settings of the web server
     * @param adapter web adapter object
     * @param _instanceSettings instance object with common and native
     * @param app express application
     */
    constructor(
        _server: unknown,
        webSettings: WebSettings,
        adapter: ioBroker.Adapter,
        _instanceSettings: ioBroker.InstanceObject | null,
        app: WebApp,
    ) {
        this.adapter = adapter;

        adapter.log.info(`${webSettings.secure ? 'Secure ' : ''}habpanel server listening on port ${webSettings.port}`);
        adapter.log.info(`habpanel web extension - Install extension on /${NAMESPACE}/`);

        app.use(`/${NAMESPACE}/`, (req, res) => {
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.setHeader('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept');
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.statusCode = 200;
            if (req.url === ROUTE_WIDGETS) {
                this.loadWidgetsList(COMMUNITY_GALLERY_URL, [], res, 1);
            } else if (req.url.startsWith(`${ROUTE_WIDGETS}/`)) {
                const id = req.url.substring(ROUTE_WIDGETS.length + 1);
                this.loadWidgetData(`${COMMUNITY_TOPIC_URL}${id}.json`, res);
            }
        });
    }

    /**
     * Read all pages of the topic list and send them as one list
     *
     * @param url page to load
     * @param topics topics of the pages, that were already loaded
     * @param res response for the browser
     * @param page number of the next page
     */
    private loadWidgetsList(url: string, topics: CommunityTopic[], res: ServerResponse, page: number): void {
        this.adapter.log.info(`habpanel web extension - Load Topics From: ${url}/`);
        this.readBody(url, res, data => {
            const parsed = JSON.parse(data) as CommunityTopicList;
            topics.push(...parsed.topic_list.topics);
            if (parsed.topic_list.more_topics_url) {
                this.loadWidgetsList(`${COMMUNITY_GALLERY_URL}?page=${page}`, topics, res, page + 1);
                return;
            }
            const widgets = topics.map(topic => ({
                id: topic.id,
                title: topic.title,
                imageUrl: topic.image_url,
                likes: topic.like_count,
                views: topic.views,
                posts: topic.post_count,
                createdDate: topic.created_at,
            }));
            res.end(JSON.stringify(widgets), 'utf8');
        });
    }

    /**
     * Read one topic and send the details of its widgets
     *
     * @param url URL of the topic
     * @param res response for the browser
     */
    private loadWidgetData(url: string, res: ServerResponse): void {
        this.adapter.log.info(`habpanel web extension - Load Widget Info From: ${url}/`);
        this.readBody(url, res, data => {
            const topic = JSON.parse(data) as CommunityTopicDetails;
            const post = topic.post_stream.posts[0];
            const item: GalleryItem = {
                id: topic.id,
                title: topic.title,
                description: post.cooked,
                author: topic.details.created_by.username,
                authorName: post.display_username,
                authorAvatarUrl: COMMUNITY_BASE_URL + topic.details.created_by.avatar_template,
                createdDate: topic.created_at,
                likes: topic.like_count,
                views: topic.views,
                posts: topic.posts_count,
                widgets: [],
            };
            this.loadWidgetLinks(
                item,
                (post.link_counts || []).map(link => link.url),
                res,
            );
        });
    }

    /**
     * Go through the links of a topic one after another, collect the widgets and send the result
     *
     * @param item details of the topic, will be extended with the found widgets
     * @param links links, that are not processed yet
     * @param res response for the browser
     */
    private loadWidgetLinks(item: GalleryItem, links: string[], res: ServerResponse): void {
        if (!links.length) {
            this.adapter.log.debug('habpanel web extension - : send result');
            res.end(JSON.stringify(item), 'utf8');
            return;
        }
        const [link, ...rest] = links;

        if (link.startsWith('https://github.com')) {
            item.githubLink = link.split('/', 5).join('/');
            this.loadWidgetLinks(item, rest, res);
        } else if (link.endsWith('.json')) {
            const sourceUrl = link.startsWith('//') ? `https:${link}` : link;
            this.adapter.log.info(`Load Widget Info From: ${sourceUrl}/`);

            get(sourceUrl, response => {
                // the name of the widget is only in the header, e.g. attachment; filename="[name].widget.json"
                const disposition = response.headers['content-disposition'];
                if (disposition?.includes('=') && disposition.includes('.widget.json')) {
                    const id = disposition
                        .split('=')[1]
                        .replaceAll('"', '')
                        .replaceAll(']', '')
                        .replaceAll('.widget.json', '');
                    item.widgets.push({ sourceUrl, id });
                }
                this.loadWidgetLinks(item, rest, res);
            }).on('error', e => {
                this.adapter.log.error(`habpanel web extension - : ${e}/`);
                this.loadWidgetLinks(item, rest, res);
            });
        } else {
            this.loadWidgetLinks(item, rest, res);
        }
    }

    /**
     * Load a URL and process the whole body. If that fails, the browser gets the error.
     * An error that is not caught here would stop the whole web adapter.
     *
     * @param url URL to load
     * @param res response for the browser
     * @param callback is called with the body. It may throw, e.g. if the body is not the expected JSON
     */
    private readBody(url: string, res: ServerResponse, callback: (data: string) => void): void {
        const onError = (e: unknown): void => {
            const message = `Cannot load ${url}: ${e instanceof Error ? e.message : String(e)}`;
            this.adapter.log.error(`habpanel web extension - ${message}`);
            res.statusCode = 502;
            res.end(JSON.stringify({ error: { message } }), 'utf8');
        };
        let data = '';
        get(url, response => {
            response.on('data', chunk => (data += chunk));
            response.on('error', onError);
            response.on('end', () => {
                this.adapter.log.debug(`HapanelAPI - Send Data "${data}"`);
                try {
                    callback(data);
                } catch (e) {
                    onError(e);
                }
            });
        }).on('error', onError);
    }
}

// The web adapter calls `new (require('iobroker.habpanel/build/lib/habpanelapi.js'))(...)`
export = HabpanelAPI;
