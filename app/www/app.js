(function() {
	// \0rolldown/runtime.js
	var __defProp = Object.defineProperty;
	var __esmMin = (fn, res, err) => () => {
		if (err) throw err[0];
		try {
			return fn && (res = fn(fn = 0)), res;
		} catch (e) {
			throw err = [e], e;
		}
	};
	var __exportAll = (all, flags) => {
		let target = Object.setPrototypeOf({}, null);
		for (var name in all) __defProp(target, name, {
			get: all[name],
			enumerable: true
		});
		if (!(flags & 1)) __defProp(target, Symbol.toStringTag, { value: "Module" });
		return flags & 2 ? target : Object.preventExtensions(target);
	}, ExceptionCode, CapacitorException, getPlatformId, createCapacitor, initCapacitorGlobal, Capacitor, registerPlugin, WebPlugin, encode, decode, CapacitorCookiesPluginWeb, readBlobAsBase64, normalizeHttpHeaders, buildUrlParams, buildRequestInit, CapacitorHttpPluginWeb, CapacitorHttp, SystemBarsStyle, SystemBarType, SystemBarsPluginWeb;
	var init_dist = __esmMin((() => {
		/*! Capacitor: https://capacitorjs.com/ - MIT License */
		(function(ExceptionCode) {
			/**
			* API is not implemented.
			*
			* This usually means the API can't be used because it is not implemented for
			* the current platform.
			*/
			ExceptionCode["Unimplemented"] = "UNIMPLEMENTED";
			/**
			* API is not available.
			*
			* This means the API can't be used right now because:
			*   - it is currently missing a prerequisite, such as network connectivity
			*   - it requires a particular platform or browser version
			*/
			ExceptionCode["Unavailable"] = "UNAVAILABLE";
		})(ExceptionCode || (ExceptionCode = {}));
		CapacitorException = class extends Error {
			constructor(message, code, data) {
				super(message);
				this.message = message;
				this.code = code;
				this.data = data;
			}
		};
		getPlatformId = (win) => {
			var _a, _b;
			if (win === null || win === void 0 ? void 0 : win.androidBridge) return "android";
			else if ((_b = (_a = win === null || win === void 0 ? void 0 : win.webkit) === null || _a === void 0 ? void 0 : _a.messageHandlers) === null || _b === void 0 ? void 0 : _b.bridge) return "ios";
			else return "web";
		};
		createCapacitor = (win) => {
			const capCustomPlatform = win.CapacitorCustomPlatform || null;
			const cap = win.Capacitor || {};
			const Plugins = cap.Plugins = cap.Plugins || {};
			const getPlatform = () => {
				return capCustomPlatform !== null ? capCustomPlatform.name : getPlatformId(win);
			};
			const isNativePlatform = () => getPlatform() !== "web";
			const isPluginAvailable = (pluginName) => {
				const plugin = registeredPlugins.get(pluginName);
				if (plugin === null || plugin === void 0 ? void 0 : plugin.platforms.has(getPlatform())) return true;
				if (getPluginHeader(pluginName)) return true;
				return false;
			};
			const getPluginHeader = (pluginName) => {
				var _a;
				return (_a = cap.PluginHeaders) === null || _a === void 0 ? void 0 : _a.find((h) => h.name === pluginName);
			};
			const handleError = (err) => win.console.error(err);
			const registeredPlugins = /* @__PURE__ */ new Map();
			const registerPlugin = (pluginName, jsImplementations = {}) => {
				const registeredPlugin = registeredPlugins.get(pluginName);
				if (registeredPlugin) {
					console.warn(`Capacitor plugin "${pluginName}" already registered. Cannot register plugins twice.`);
					return registeredPlugin.proxy;
				}
				const platform = getPlatform();
				const pluginHeader = getPluginHeader(pluginName);
				let jsImplementation;
				const loadPluginImplementation = async () => {
					if (!jsImplementation && platform in jsImplementations) jsImplementation = typeof jsImplementations[platform] === "function" ? jsImplementation = await jsImplementations[platform]() : jsImplementation = jsImplementations[platform];
					else if (capCustomPlatform !== null && !jsImplementation && "web" in jsImplementations) jsImplementation = typeof jsImplementations["web"] === "function" ? jsImplementation = await jsImplementations["web"]() : jsImplementation = jsImplementations["web"];
					return jsImplementation;
				};
				const createPluginMethod = (impl, prop) => {
					var _a, _b;
					if (pluginHeader) {
						const methodHeader = pluginHeader === null || pluginHeader === void 0 ? void 0 : pluginHeader.methods.find((m) => prop === m.name);
						if (methodHeader) {
							if (methodHeader.rtype === "promise") return (options) => cap.nativePromise(pluginName, prop.toString(), options);
							else return (options, callback) => cap.nativeCallback(pluginName, prop.toString(), options, callback);
						} else if (impl) return (_a = impl[prop]) === null || _a === void 0 ? void 0 : _a.bind(impl);
					} else if (impl) return (_b = impl[prop]) === null || _b === void 0 ? void 0 : _b.bind(impl);
					else throw new CapacitorException(`"${pluginName}" plugin is not implemented on ${platform}`, ExceptionCode.Unimplemented);
				};
				const createPluginMethodWrapper = (prop) => {
					let remove;
					const wrapper = (...args) => {
						const p = loadPluginImplementation().then((impl) => {
							const fn = createPluginMethod(impl, prop);
							if (fn) {
								const p = fn(...args);
								remove = p === null || p === void 0 ? void 0 : p.remove;
								return p;
							} else throw new CapacitorException(`"${pluginName}.${prop}()" is not implemented on ${platform}`, ExceptionCode.Unimplemented);
						});
						if (prop === "addListener") p.remove = async () => remove();
						return p;
					};
					wrapper.toString = () => `${prop.toString()}() { [capacitor code] }`;
					Object.defineProperty(wrapper, "name", {
						value: prop,
						writable: false,
						configurable: false
					});
					return wrapper;
				};
				const addListener = createPluginMethodWrapper("addListener");
				const removeListener = createPluginMethodWrapper("removeListener");
				const addListenerNative = (eventName, callback) => {
					const call = addListener({ eventName }, callback).then((callbackId) => callbackId);
					const remove = async () => {
						const callbackId = await call;
						await removeListener({
							eventName,
							callbackId
						});
					};
					const p = new Promise((resolve) => call.then(() => resolve({ remove })));
					p.remove = async () => {
						console.warn(`Using addListener() without 'await' is deprecated.`);
						await remove();
					};
					return p;
				};
				const proxy = new Proxy({}, { get(_, prop) {
					switch (prop) {
						case "$$typeof": return;
						case "toJSON": return () => ({});
						case "addListener": return pluginHeader ? addListenerNative : addListener;
						case "removeListener": return removeListener;
						default: return createPluginMethodWrapper(prop);
					}
				} });
				Plugins[pluginName] = proxy;
				registeredPlugins.set(pluginName, {
					name: pluginName,
					proxy,
					platforms: /* @__PURE__ */ new Set([...Object.keys(jsImplementations), ...pluginHeader ? [platform] : []])
				});
				return proxy;
			};
			if (!cap.convertFileSrc) cap.convertFileSrc = (filePath) => filePath;
			cap.getPlatform = getPlatform;
			cap.handleError = handleError;
			cap.isNativePlatform = isNativePlatform;
			cap.isPluginAvailable = isPluginAvailable;
			cap.registerPlugin = registerPlugin;
			cap.Exception = CapacitorException;
			cap.DEBUG = !!cap.DEBUG;
			cap.isLoggingEnabled = !!cap.isLoggingEnabled;
			return cap;
		};
		initCapacitorGlobal = (win) => win.Capacitor = createCapacitor(win);
		Capacitor = /*#__PURE__*/ initCapacitorGlobal(typeof globalThis !== "undefined" ? globalThis : typeof self !== "undefined" ? self : typeof window !== "undefined" ? window : typeof global !== "undefined" ? global : {});
		registerPlugin = Capacitor.registerPlugin;
		WebPlugin = class {
			constructor() {
				this.listeners = {};
				this.retainedEventArguments = {};
				this.windowListeners = {};
			}
			addListener(eventName, listenerFunc) {
				let firstListener = false;
				if (!this.listeners[eventName]) {
					this.listeners[eventName] = [];
					firstListener = true;
				}
				this.listeners[eventName].push(listenerFunc);
				const windowListener = this.windowListeners[eventName];
				if (windowListener && !windowListener.registered) this.addWindowListener(windowListener);
				if (firstListener) this.sendRetainedArgumentsForEvent(eventName);
				const remove = async () => this.removeListener(eventName, listenerFunc);
				return Promise.resolve({ remove });
			}
			async removeAllListeners() {
				this.listeners = {};
				for (const listener in this.windowListeners) this.removeWindowListener(this.windowListeners[listener]);
				this.windowListeners = {};
			}
			notifyListeners(eventName, data, retainUntilConsumed) {
				const listeners = this.listeners[eventName];
				if (!listeners) {
					if (retainUntilConsumed) {
						let args = this.retainedEventArguments[eventName];
						if (!args) args = [];
						args.push(data);
						this.retainedEventArguments[eventName] = args;
					}
					return;
				}
				listeners.forEach((listener) => listener(data));
			}
			hasListeners(eventName) {
				var _a;
				return !!((_a = this.listeners[eventName]) === null || _a === void 0 ? void 0 : _a.length);
			}
			registerWindowListener(windowEventName, pluginEventName) {
				this.windowListeners[pluginEventName] = {
					registered: false,
					windowEventName,
					pluginEventName,
					handler: (event) => {
						this.notifyListeners(pluginEventName, event);
					}
				};
			}
			unimplemented(msg = "not implemented") {
				return new Capacitor.Exception(msg, ExceptionCode.Unimplemented);
			}
			unavailable(msg = "not available") {
				return new Capacitor.Exception(msg, ExceptionCode.Unavailable);
			}
			async removeListener(eventName, listenerFunc) {
				const listeners = this.listeners[eventName];
				if (!listeners) return;
				const index = listeners.indexOf(listenerFunc);
				if (index !== -1) this.listeners[eventName].splice(index, 1);
				if (!this.listeners[eventName].length) this.removeWindowListener(this.windowListeners[eventName]);
			}
			addWindowListener(handle) {
				window.addEventListener(handle.windowEventName, handle.handler);
				handle.registered = true;
			}
			removeWindowListener(handle) {
				if (!handle) return;
				window.removeEventListener(handle.windowEventName, handle.handler);
				handle.registered = false;
			}
			sendRetainedArgumentsForEvent(eventName) {
				const args = this.retainedEventArguments[eventName];
				if (!args) return;
				delete this.retainedEventArguments[eventName];
				args.forEach((arg) => {
					this.notifyListeners(eventName, arg);
				});
			}
		};
		encode = (str) => encodeURIComponent(str).replace(/%(2[346B]|5E|60|7C)/g, decodeURIComponent).replace(/[()]/g, escape);
		decode = (str) => str.replace(/(%[\dA-F]{2})+/gi, decodeURIComponent);
		CapacitorCookiesPluginWeb = class extends WebPlugin {
			async getCookies() {
				const cookies = document.cookie;
				const cookieMap = {};
				cookies.split(";").forEach((cookie) => {
					if (cookie.length <= 0) return;
					let [key, value] = cookie.replace(/=/, "CAP_COOKIE").split("CAP_COOKIE");
					key = decode(key).trim();
					value = decode(value).trim();
					cookieMap[key] = value;
				});
				return cookieMap;
			}
			async setCookie(options) {
				try {
					const encodedKey = encode(options.key);
					const encodedValue = encode(options.value);
					const expires = options.expires ? `; expires=${options.expires.replace("expires=", "")}` : "";
					const path = (options.path || "/").replace("path=", "");
					const domain = options.url != null && options.url.length > 0 ? `domain=${options.url}` : "";
					document.cookie = `${encodedKey}=${encodedValue || ""}${expires}; path=${path}; ${domain};`;
				} catch (error) {
					return Promise.reject(error);
				}
			}
			async deleteCookie(options) {
				try {
					document.cookie = `${options.key}=; Max-Age=0`;
				} catch (error) {
					return Promise.reject(error);
				}
			}
			async clearCookies() {
				try {
					const cookies = document.cookie.split(";") || [];
					for (const cookie of cookies) document.cookie = cookie.replace(/^ +/, "").replace(/=.*/, `=;expires=${(/* @__PURE__ */ new Date()).toUTCString()};path=/`);
				} catch (error) {
					return Promise.reject(error);
				}
			}
			async clearAllCookies() {
				try {
					await this.clearCookies();
				} catch (error) {
					return Promise.reject(error);
				}
			}
		};
		registerPlugin("CapacitorCookies", { web: () => new CapacitorCookiesPluginWeb() });
		readBlobAsBase64 = async (blob) => new Promise((resolve, reject) => {
			const reader = new FileReader();
			reader.onload = () => {
				const base64String = reader.result;
				resolve(base64String.indexOf(",") >= 0 ? base64String.split(",")[1] : base64String);
			};
			reader.onerror = (error) => reject(error);
			reader.readAsDataURL(blob);
		});
		normalizeHttpHeaders = (headers = {}) => {
			const originalKeys = Object.keys(headers);
			return Object.keys(headers).map((k) => k.toLocaleLowerCase()).reduce((acc, key, index) => {
				acc[key] = headers[originalKeys[index]];
				return acc;
			}, {});
		};
		buildUrlParams = (params, shouldEncode = true) => {
			if (!params) return null;
			return Object.entries(params).reduce((accumulator, entry) => {
				const [key, value] = entry;
				let encodedValue;
				let item;
				if (Array.isArray(value)) {
					item = "";
					value.forEach((str) => {
						encodedValue = shouldEncode ? encodeURIComponent(str) : str;
						item += `${key}=${encodedValue}&`;
					});
					item.slice(0, -1);
				} else {
					encodedValue = shouldEncode ? encodeURIComponent(value) : value;
					item = `${key}=${encodedValue}`;
				}
				return `${accumulator}&${item}`;
			}, "").substr(1);
		};
		buildRequestInit = (options, extra = {}) => {
			const output = Object.assign({
				method: options.method || "GET",
				headers: options.headers
			}, extra);
			const type = normalizeHttpHeaders(options.headers)["content-type"] || "";
			if (typeof options.data === "string") output.body = options.data;
			else if (type.includes("application/x-www-form-urlencoded")) {
				const params = new URLSearchParams();
				for (const [key, value] of Object.entries(options.data || {})) params.set(key, value);
				output.body = params.toString();
			} else if (type.includes("multipart/form-data") || options.data instanceof FormData) {
				const form = new FormData();
				if (options.data instanceof FormData) options.data.forEach((value, key) => {
					form.append(key, value);
				});
				else for (const key of Object.keys(options.data)) form.append(key, options.data[key]);
				output.body = form;
				const headers = new Headers(output.headers);
				headers.delete("content-type");
				output.headers = headers;
			} else if (type.includes("application/json") || typeof options.data === "object") output.body = JSON.stringify(options.data);
			return output;
		};
		CapacitorHttpPluginWeb = class extends WebPlugin {
			/**
			* Perform an Http request given a set of options
			* @param options Options to build the HTTP request
			*/
			async request(options) {
				const requestInit = buildRequestInit(options, options.webFetchExtra);
				const urlParams = buildUrlParams(options.params, options.shouldEncodeUrlParams);
				const url = urlParams ? `${options.url}?${urlParams}` : options.url;
				const response = await fetch(url, requestInit);
				const contentType = response.headers.get("content-type") || "";
				let { responseType = "text" } = response.ok ? options : {};
				if (contentType.includes("application/json")) responseType = "json";
				let data;
				let blob;
				switch (responseType) {
					case "arraybuffer":
					case "blob":
						blob = await response.blob();
						data = await readBlobAsBase64(blob);
						break;
					case "json":
						data = await response.json();
						break;
					default: data = await response.text();
				}
				const headers = {};
				response.headers.forEach((value, key) => {
					headers[key] = value;
				});
				return {
					data,
					headers,
					status: response.status,
					url: response.url
				};
			}
			/**
			* Perform an Http GET request given a set of options
			* @param options Options to build the HTTP request
			*/
			async get(options) {
				return this.request(Object.assign(Object.assign({}, options), { method: "GET" }));
			}
			/**
			* Perform an Http POST request given a set of options
			* @param options Options to build the HTTP request
			*/
			async post(options) {
				return this.request(Object.assign(Object.assign({}, options), { method: "POST" }));
			}
			/**
			* Perform an Http PUT request given a set of options
			* @param options Options to build the HTTP request
			*/
			async put(options) {
				return this.request(Object.assign(Object.assign({}, options), { method: "PUT" }));
			}
			/**
			* Perform an Http PATCH request given a set of options
			* @param options Options to build the HTTP request
			*/
			async patch(options) {
				return this.request(Object.assign(Object.assign({}, options), { method: "PATCH" }));
			}
			/**
			* Perform an Http DELETE request given a set of options
			* @param options Options to build the HTTP request
			*/
			async delete(options) {
				return this.request(Object.assign(Object.assign({}, options), { method: "DELETE" }));
			}
		};
		CapacitorHttp = registerPlugin("CapacitorHttp", { web: () => new CapacitorHttpPluginWeb() });
		(function(SystemBarsStyle) {
			/**
			* Light system bar content on a dark background.
			*
			* @since 8.0.0
			*/
			SystemBarsStyle["Dark"] = "DARK";
			/**
			* For dark system bar content on a light background.
			*
			* @since 8.0.0
			*/
			SystemBarsStyle["Light"] = "LIGHT";
			/**
			* The style is based on the device appearance or the underlying content.
			* If the device is using Dark mode, the system bars content will be light.
			* If the device is using Light mode, the system bars content will be dark.
			*
			* @since 8.0.0
			*/
			SystemBarsStyle["Default"] = "DEFAULT";
		})(SystemBarsStyle || (SystemBarsStyle = {}));
		(function(SystemBarType) {
			/**
			* The top status bar on both Android and iOS.
			*
			* @since 8.0.0
			*/
			SystemBarType["StatusBar"] = "StatusBar";
			/**
			* The navigation bar (or gesture bar on iOS) on both Android and iOS.
			*
			* @since 8.0.0
			*/
			SystemBarType["NavigationBar"] = "NavigationBar";
		})(SystemBarType || (SystemBarType = {}));
		SystemBarsPluginWeb = class extends WebPlugin {
			async setStyle() {
				this.unavailable("not available for web");
			}
			async setAnimation() {
				this.unavailable("not available for web");
			}
			async show() {
				this.unavailable("not available for web");
			}
			async hide() {
				this.unavailable("not available for web");
			}
		};
		registerPlugin("SystemBars", { web: () => new SystemBarsPluginWeb() });
	}));
	// \0vite/preload-helper.js
	init_dist();
	var __vitePreload = function preload(baseModule, deps, importerUrl) {
		let promise = Promise.resolve();
		function handlePreloadError(err) {
			const e = new Event("vite:preloadError", { cancelable: true });
			e.payload = err;
			window.dispatchEvent(e);
			if (!e.defaultPrevented) throw err;
		}
		return promise.then((res) => {
			for (const item of res || []) {
				if (item.status !== "rejected") continue;
				handlePreloadError(item.reason);
			}
			return baseModule().catch(handlePreloadError);
		});
	};
	// node_modules/@capacitor/geolocation/dist/esm/web.js
	var web_exports$3 = /* @__PURE__ */ __exportAll({
		Geolocation: () => Geolocation$1,
		GeolocationWeb: () => GeolocationWeb
	});
	var GeolocationWeb, Geolocation$1;
	var init_web$3 = __esmMin((() => {
		GeolocationWeb = class extends WebPlugin {
			constructor() {
				super();
				this.latestOrientation = null;
				if (typeof window !== "undefined") {
					const win = window;
					if ("ondeviceorientationabsolute" in win) win.addEventListener("deviceorientationabsolute", (event) => this.updateOrientation(event, true), true);
					else if ("ondeviceorientation" in win) win.addEventListener("deviceorientation", (event) => this.updateOrientation(event, false), true);
				}
			}
			updateOrientation(event, isAbsolute) {
				let trueHeading = null;
				let magneticHeading = null;
				let headingAccuracy = null;
				if (isAbsolute && event.alpha !== null) trueHeading = (360 - event.alpha) % 360;
				else if (event.webkitCompassHeading !== void 0 && event.webkitCompassHeading !== null) {
					magneticHeading = event.webkitCompassHeading;
					headingAccuracy = event.webkitCompassAccuracy;
				} else if (event.alpha !== null && event.absolute === true) trueHeading = (360 - event.alpha) % 360;
				else if (event.alpha !== null) magneticHeading = (360 - event.alpha) % 360;
				if (trueHeading !== null || magneticHeading !== null) this.latestOrientation = {
					trueHeading,
					magneticHeading,
					headingAccuracy
				};
			}
			augmentPosition(pos, isWatch = false) {
				var _a, _b, _c, _d, _e, _f, _g;
				const coords = pos.coords;
				const orientation = isWatch ? this.latestOrientation : null;
				const heading = (_c = (_b = (_a = orientation === null || orientation === void 0 ? void 0 : orientation.trueHeading) !== null && _a !== void 0 ? _a : orientation === null || orientation === void 0 ? void 0 : orientation.magneticHeading) !== null && _b !== void 0 ? _b : isWatch ? coords.heading : null) !== null && _c !== void 0 ? _c : null;
				return {
					timestamp: pos.timestamp,
					coords: {
						latitude: coords.latitude,
						longitude: coords.longitude,
						accuracy: coords.accuracy,
						altitude: coords.altitude,
						altitudeAccuracy: coords.altitudeAccuracy,
						speed: coords.speed,
						heading,
						magneticHeading: (_d = orientation === null || orientation === void 0 ? void 0 : orientation.magneticHeading) !== null && _d !== void 0 ? _d : null,
						trueHeading: (_e = orientation === null || orientation === void 0 ? void 0 : orientation.trueHeading) !== null && _e !== void 0 ? _e : null,
						headingAccuracy: (_f = orientation === null || orientation === void 0 ? void 0 : orientation.headingAccuracy) !== null && _f !== void 0 ? _f : null,
						course: (_g = isWatch ? coords.heading : null) !== null && _g !== void 0 ? _g : null
					}
				};
			}
			async getCurrentPosition(options) {
				return new Promise((resolve, reject) => {
					navigator.geolocation.getCurrentPosition((pos) => {
						resolve(this.augmentPosition(pos, false));
					}, (err) => {
						reject(err);
					}, Object.assign({
						enableHighAccuracy: false,
						timeout: 1e4,
						maximumAge: 0
					}, options));
				});
			}
			async watchPosition(options, callback) {
				return `${navigator.geolocation.watchPosition((pos) => {
					callback(this.augmentPosition(pos, true));
				}, (err) => {
					callback(null, err);
				}, Object.assign({
					enableHighAccuracy: false,
					timeout: 1e4,
					maximumAge: 0,
					minimumUpdateInterval: 5e3
				}, options))}`;
			}
			async clearWatch(options) {
				navigator.geolocation.clearWatch(parseInt(options.id, 10));
			}
			async checkPermissions() {
				if (typeof navigator === "undefined" || !navigator.permissions) throw this.unavailable("Permissions API not available in this browser");
				const permission = await navigator.permissions.query({ name: "geolocation" });
				return {
					location: permission.state,
					coarseLocation: permission.state
				};
			}
			async requestPermissions() {
				throw this.unimplemented("Not implemented on web.");
			}
			async getLocationButtonState() {
				return { state: "unavailable" };
			}
		};
		Geolocation$1 = new GeolocationWeb();
	}));
	// src/modules/geolocation-plugin.js
	init_dist();
	var Geolocation = registerPlugin("Geolocation", { web: () => __vitePreload(() => Promise.resolve().then(() => (init_web$3(), web_exports$3)).then((m) => new m.GeolocationWeb()), void 0, {}.url) });
	// src/modules/position-watch.js
	function toPosition(loc) {
		if (!loc) return null;
		return {
			coords: {
				latitude: loc.latitude,
				longitude: loc.longitude,
				accuracy: loc.accuracy == null ? null : loc.accuracy,
				speed: loc.speed == null ? null : loc.speed,
				heading: loc.bearing == null ? null : loc.bearing,
				altitude: loc.altitude == null ? null : loc.altitude
			},
			timestamp: Number.isFinite(loc.time) ? loc.time : Date.now()
		};
	}
	function watchPosition({ native, plugin, geolocation, background, backgroundText, onPosition, onError, onMode }) {
		let cancelled = false, id = null, bgId = null;
		const options = {
			enableHighAccuracy: true,
			maximumAge: 5e3,
			timeout: 2e4,
			minimumUpdateInterval: 1e4,
			interval: 1e4
		};
		const clear = () => {
			if (bgId !== null) {
				Promise.resolve(background.removeWatcher({ id: bgId })).catch(() => {});
				bgId = null;
			}
			if (id === null) return;
			if (native) Promise.resolve(plugin.clearWatch({ id })).catch(() => {});
			else geolocation.clearWatch(id);
			id = null;
		};
		const success = (pos) => {
			if (!cancelled) onPosition(pos);
		};
		const failure = (err) => {
			if (!cancelled) onError(err);
		};
		const mode = (m) => {
			if (!cancelled && onMode) onMode(m);
		};
		const foreground = async () => {
			const permission = await plugin.requestPermissions({ permissions: ["location"] });
			if (cancelled) return;
			if (permission.location !== "granted") throw new Error("Allow precise location permission to share GPS.");
			id = await plugin.watchPosition(options, (pos, err) => err ? failure(err) : pos && success(pos));
			mode("foreground");
			if (cancelled) clear();
		};
		if (native && background) Promise.resolve().then(async () => {
			const t = backgroundText || {};
			bgId = await background.addWatcher({
				backgroundTitle: t.title || "GoldenHour is sharing your location",
				backgroundMessage: t.message || "The hospital is following the ambulance. Tap to open GoldenHour.",
				requestPermissions: true,
				stale: false,
				distanceFilter: 10
			}, (loc, err) => {
				if (err) {
					failure(err);
					return;
				}
				const pos = toPosition(loc);
				if (pos) success(pos);
			});
			if (cancelled) {
				clear();
				return;
			}
			mode("background");
		}).catch(async (err) => {
			bgId = null;
			if (cancelled) return;
			try {
				await foreground();
			} catch (e) {
				failure(e || err);
			}
		});
		else if (native) Promise.resolve().then(foreground).catch(failure);
		else try {
			if (!geolocation || !geolocation.watchPosition) throw new Error("Location service is unavailable.");
			id = geolocation.watchPosition(success, failure, options);
			mode("browser");
		} catch (err) {
			failure(err);
		}
		return () => {
			cancelled = true;
			clear();
		};
	}
	// node_modules/@capacitor/local-notifications/dist/esm/definitions.js
	/**
	* Day of the week. Used for scheduling notifications on a particular weekday.
	*/
	var Weekday;
	(function(Weekday) {
		Weekday[Weekday["Sunday"] = 1] = "Sunday";
		Weekday[Weekday["Monday"] = 2] = "Monday";
		Weekday[Weekday["Tuesday"] = 3] = "Tuesday";
		Weekday[Weekday["Wednesday"] = 4] = "Wednesday";
		Weekday[Weekday["Thursday"] = 5] = "Thursday";
		Weekday[Weekday["Friday"] = 6] = "Friday";
		Weekday[Weekday["Saturday"] = 7] = "Saturday";
	})(Weekday || (Weekday = {}));
	// node_modules/@capacitor/local-notifications/dist/esm/web.js
	var web_exports$2 = /* @__PURE__ */ __exportAll({ LocalNotificationsWeb: () => LocalNotificationsWeb });
	var LocalNotificationsWeb;
	var init_web$2 = __esmMin((() => {
		init_dist();
		LocalNotificationsWeb = class extends WebPlugin {
			constructor() {
				super(...arguments);
				this.pending = [];
				this.deliveredNotifications = [];
				this.hasNotificationSupport = () => {
					if (!("Notification" in window) || !Notification.requestPermission) return false;
					if (Notification.permission !== "granted") try {
						new Notification("");
					} catch (e) {
						if (e instanceof Error && e.name === "TypeError") return false;
					}
					return true;
				};
			}
			async getDeliveredNotifications() {
				const deliveredSchemas = [];
				for (const notification of this.deliveredNotifications) {
					const deliveredSchema = {
						title: notification.title,
						id: parseInt(notification.tag),
						body: notification.body
					};
					deliveredSchemas.push(deliveredSchema);
				}
				return { notifications: deliveredSchemas };
			}
			async removeDeliveredNotifications(delivered) {
				for (const toRemove of delivered.notifications) {
					const found = this.deliveredNotifications.find((n) => n.tag === String(toRemove.id));
					found === null || found === void 0 || found.close();
					this.deliveredNotifications = this.deliveredNotifications.filter(() => !found);
				}
			}
			async removeDeliveredNotificationsById(options) {
				for (const id of options.ids) {
					const found = this.deliveredNotifications.find((n) => n.tag === String(id));
					found === null || found === void 0 || found.close();
					this.deliveredNotifications = this.deliveredNotifications.filter((n) => n !== found);
				}
			}
			async removeAllDeliveredNotifications() {
				for (const notification of this.deliveredNotifications) notification.close();
				this.deliveredNotifications = [];
			}
			async getByIds(options) {
				const ids = options.ids.map((id) => String(id));
				const scheduled = this.pending.filter((n) => ids.includes(String(n.id)));
				const delivered = this.deliveredNotifications.filter((n) => ids.includes(n.tag)).map((n) => this.deliveredToSchema(n));
				return { notifications: [...scheduled, ...delivered] };
			}
			async getAll(options) {
				const scheduled = [...this.pending];
				const delivered = this.deliveredNotifications.map((n) => this.deliveredToSchema(n));
				if ((options === null || options === void 0 ? void 0 : options.state) === "SCHEDULED") return { notifications: scheduled };
				if ((options === null || options === void 0 ? void 0 : options.state) === "TRIGGERED") return { notifications: delivered };
				return { notifications: [...scheduled, ...delivered] };
			}
			deliveredToSchema(notification) {
				return {
					title: notification.title,
					id: parseInt(notification.tag),
					body: notification.body
				};
			}
			async createChannel() {
				throw this.unimplemented("Not implemented on web.");
			}
			async deleteChannel() {
				throw this.unimplemented("Not implemented on web.");
			}
			async listChannels() {
				throw this.unimplemented("Not implemented on web.");
			}
			async schedule(options) {
				if (!this.hasNotificationSupport()) throw this.unavailable("Notifications not supported in this browser.");
				for (const notification of options.notifications) this.sendNotification(notification);
				return { notifications: options.notifications.map((notification) => ({ id: notification.id })) };
			}
			async update(options) {
				if (!this.hasNotificationSupport()) throw this.unavailable("Notifications not supported in this browser.");
				const updated = [];
				for (const notification of options.notifications) {
					const index = this.pending.findIndex((n) => n.id === notification.id);
					if (index === -1) continue;
					this.pending.splice(index, 1);
					this.sendNotification(notification);
					updated.push(notification);
				}
				return { notifications: updated.map((notification) => ({ id: notification.id })) };
			}
			async getPending() {
				return { notifications: this.pending };
			}
			async cancelAll() {
				this.pending = [];
			}
			async registerActionTypes() {
				throw this.unimplemented("Not implemented on web.");
			}
			async cancel(pending) {
				this.pending = this.pending.filter((notification) => !pending.notifications.find((n) => n.id === notification.id));
			}
			async areEnabled() {
				const { display } = await this.checkPermissions();
				return { value: display === "granted" };
			}
			async changeExactNotificationSetting() {
				throw this.unimplemented("Not implemented on web.");
			}
			async checkExactNotificationSetting() {
				throw this.unimplemented("Not implemented on web.");
			}
			async requestPermissions() {
				if (!this.hasNotificationSupport()) throw this.unavailable("Notifications not supported in this browser.");
				return { display: this.transformNotificationPermission(await Notification.requestPermission()) };
			}
			async checkPermissions() {
				if (!this.hasNotificationSupport()) throw this.unavailable("Notifications not supported in this browser.");
				return { display: this.transformNotificationPermission(Notification.permission) };
			}
			transformNotificationPermission(permission) {
				switch (permission) {
					case "granted": return "granted";
					case "denied": return "denied";
					default: return "prompt";
				}
			}
			sendPending() {
				var _a;
				const toRemove = [];
				const now = (/* @__PURE__ */ new Date()).getTime();
				for (const notification of this.pending) if (((_a = notification.schedule) === null || _a === void 0 ? void 0 : _a.at) && notification.schedule.at.getTime() <= now) {
					this.buildNotification(notification);
					toRemove.push(notification);
				}
				this.pending = this.pending.filter((notification) => !toRemove.find((n) => n === notification));
			}
			sendNotification(notification) {
				var _a;
				if ((_a = notification.schedule) === null || _a === void 0 ? void 0 : _a.at) {
					const diff = notification.schedule.at.getTime() - (/* @__PURE__ */ new Date()).getTime();
					this.pending.push(notification);
					setTimeout(() => {
						this.sendPending();
					}, diff);
					return;
				}
				this.buildNotification(notification);
			}
			buildNotification(notification) {
				const localNotification = new Notification(notification.title, {
					body: notification.body,
					tag: String(notification.id)
				});
				localNotification.addEventListener("click", this.onClick.bind(this, notification), false);
				localNotification.addEventListener("show", this.onShow.bind(this, notification), false);
				localNotification.addEventListener("close", () => {
					this.deliveredNotifications = this.deliveredNotifications.filter(() => !this);
				}, false);
				this.deliveredNotifications.push(localNotification);
				return localNotification;
			}
			onClick(notification) {
				const data = {
					actionId: "tap",
					notification
				};
				this.notifyListeners("localNotificationActionPerformed", data);
			}
			onShow(notification) {
				this.notifyListeners("localNotificationReceived", notification);
			}
		};
	}));
	// node_modules/@capacitor/local-notifications/dist/esm/index.js
	init_dist();
	var LocalNotifications = registerPlugin("LocalNotifications", { web: () => __vitePreload(() => Promise.resolve().then(() => (init_web$2(), web_exports$2)).then((m) => new m.LocalNotificationsWeb()), void 0, {}.url) });
	// src/modules/native-bridge.js
	init_dist();
	var BackgroundGeolocation = registerPlugin("BackgroundGeolocation");
	/** fetch(url, { method, headers, body, signal }) over native HTTP; resolves to { ok, status, json() }. */
	function nativeFetch(url, opts) {
		const o = opts || {};
		let data;
		if (o.body != null) try {
			data = JSON.parse(o.body);
		} catch (_) {
			data = o.body;
		}
		return CapacitorHttp.request({
			url,
			method: o.method || "GET",
			headers: o.headers || {},
			data,
			connectTimeout: 8e3,
			readTimeout: 8e3
		}).then((res) => {
			const body = res.data;
			return {
				ok: res.status >= 200 && res.status < 300,
				status: res.status,
				json: () => Promise.resolve(typeof body === "string" ? (() => {
					try {
						return JSON.parse(body);
					} catch (_) {
						return {};
					}
				})() : body || {})
			};
		});
	}
	var nextId = 1;
	var permission = null;
	/** Ask once, at the start of a trip (Android 13+ also needs it for the GPS notification). */
	async function prepareNotifications(native) {
		try {
			if (native) {
				permission = (await LocalNotifications.checkPermissions()).display === "granted" ? "granted" : (await LocalNotifications.requestPermissions()).display;
				try {
					await LocalNotifications.createChannel({
						id: "trip",
						name: "Trip updates",
						description: "Accepted, messages from the ER, bay and transfers",
						importance: 5,
						vibration: true
					});
				} catch (_) {}
			} else if (typeof Notification !== "undefined") permission = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
		} catch (_) {
			permission = "denied";
		}
		return permission;
	}
	/** Show a notification now. Never throws. */
	async function notify(native, title, body) {
		try {
			if (permission !== "granted") return false;
			if (native) await LocalNotifications.schedule({ notifications: [{
				id: nextId++ % 1e5 + 1,
				title,
				body,
				channelId: "trip",
				smallIcon: "ic_stat_goldenhour"
			}] });
			else if (typeof Notification !== "undefined") new Notification(title, {
				body,
				tag: "goldenhour-trip-" + nextId++
			});
			return true;
		} catch (_) {
			return false;
		}
	}
	// src/modules/arrival.js
	async function recordArrival({ socket, fetch: fetcher, apiRoot, caseCode, crewToken, timeoutMs = 5e3 }) {
		if (socket && socket.connected) {
			const ack = await new Promise((resolve) => {
				const timer = setTimeout(() => resolve(null), timeoutMs);
				socket.emit("ambulance:arrived", {
					case_code: caseCode,
					crew_token: crewToken
				}, (body) => {
					clearTimeout(timer);
					resolve(body);
				});
			});
			if (ack && ack.success === true) return ack;
			if (ack && ack.success === false) throw new Error(ack.message || "Arrival was refused");
		}
		if (!apiRoot || typeof fetcher !== "function") throw new Error("No connection to the server");
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), timeoutMs);
		try {
			const response = await fetcher(apiRoot + "/requests/" + encodeURIComponent(caseCode) + "/arrived", {
				method: "POST",
				signal: controller.signal,
				headers: { "X-Crew-Token": crewToken || "" }
			});
			const body = await response.json();
			if (!response.ok || !body || body.success !== true || body.status !== "ARRIVED") throw new Error(body && body.message || "Arrival was refused");
			return body;
		} finally {
			clearTimeout(timer);
		}
	}
	/**
	* A browser / Capacitor position → the fix to send, or why not.
	* @returns {{ok:true, fix}|{ok:false, reason:'NO_COORDS'|'OLD_FIX'|'TOO_ROUGH', accuracy_m?:number}}
	*/
	function fixFromPosition(pos, now) {
		const t = now == null ? Date.now() : now;
		const c = pos && pos.coords;
		const lat = c ? Number(c.latitude) : NaN, lng = c ? Number(c.longitude) : NaN;
		if (!c || c.latitude == null || c.longitude == null || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || lat === 0 && lng === 0) return {
			ok: false,
			reason: "NO_COORDS"
		};
		const ts = pos.timestamp;
		if (!Number.isFinite(ts) || t - ts > 3e4 || ts > t + 3e4) return {
			ok: false,
			reason: "OLD_FIX"
		};
		const accuracy = c.accuracy == null || !Number.isFinite(Number(c.accuracy)) ? null : Math.round(Number(c.accuracy));
		if (accuracy != null && accuracy > 2e3) return {
			ok: false,
			reason: "TOO_ROUGH",
			accuracy_m: accuracy
		};
		return {
			ok: true,
			fix: {
				lat,
				lng,
				accuracy_m: accuracy,
				speed_kmh: c.speed != null && Number.isFinite(Number(c.speed)) && c.speed >= 0 ? Math.round(c.speed * 3.6) : null,
				at: new Date(ts).toISOString(),
				approximate: accuracy != null && accuracy > 200
			}
		};
	}
	/**
	* Send one fix. Resolves { success, via:'socket'|'http', approximate, reason?, message? };
	* never rejects, because a lost fix is replaced by the next one ten seconds later.
	*/
	async function sharePosition({ socket, fetch: fetcher, apiRoot, caseCode, crewToken, fix, timeoutMs = 6e3 }) {
		const payload = {
			case_code: caseCode,
			crew_token: crewToken,
			lat: fix.lat,
			lng: fix.lng,
			accuracy_m: fix.accuracy_m,
			speed_kmh: fix.speed_kmh,
			source: "gps",
			at: fix.at
		};
		if (socket && socket.connected) {
			const ack = await new Promise((resolve) => {
				const timer = setTimeout(() => resolve(null), timeoutMs);
				try {
					socket.emit("ambulance:position", payload, (body) => {
						clearTimeout(timer);
						resolve(body || null);
					});
				} catch (_) {
					clearTimeout(timer);
					resolve(null);
				}
			});
			if (ack && ack.success === true) return {
				success: true,
				via: "socket",
				approximate: !!fix.approximate
			};
			if (ack && ack.success === false) return {
				success: false,
				via: "socket",
				reason: ack.reason,
				message: ack.message
			};
		}
		if (!apiRoot || typeof fetcher !== "function") return {
			success: false,
			via: "none",
			reason: "OFFLINE",
			message: "No connection to the server"
		};
		const controller = typeof AbortController === "function" ? new AbortController() : null;
		const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
		try {
			const response = await fetcher(apiRoot + "/requests/" + encodeURIComponent(caseCode) + "/position", {
				method: "POST",
				signal: controller ? controller.signal : void 0,
				headers: {
					"Content-Type": "application/json",
					"X-Crew-Token": crewToken || ""
				},
				body: JSON.stringify(payload)
			});
			const body = await response.json().catch(() => ({}));
			if (response.ok && body && body.success === true) return {
				success: true,
				via: "http",
				approximate: !!fix.approximate
			};
			return {
				success: false,
				via: "http",
				reason: body && body.reason || "HTTP_" + response.status,
				message: body && body.message
			};
		} catch (err) {
			return {
				success: false,
				via: "http",
				reason: "OFFLINE",
				message: "No connection to the server"
			};
		} finally {
			if (timer) clearTimeout(timer);
		}
	}
	/** What the crew sees under "Live tracking" for a result or a refused fix. */
	function describeShare(result) {
		if (!result) return "Waiting for GPS…";
		if (result.reason === "TOO_ROUGH") return "GPS too rough to share (±" + (result.accuracy_m >= 1e3 ? (result.accuracy_m / 1e3).toFixed(1) + " km" : result.accuracy_m + " m") + ") — move into the open";
		if (result.reason === "OLD_FIX") return "Waiting for a fresh GPS fix…";
		if (result.reason === "NO_COORDS") return "Waiting for GPS…";
		if (result.success) {
			const how = result.via === "http" ? " (backup connection)" : "";
			return result.approximate ? "Approximate location shared with the hospital" + how + " — GPS is rough here" : "GPS location delivered to the accepting hospital" + how;
		}
		if (result.reason === "OFFLINE") return "No connection — location will be sent when the signal returns";
		if (result.reason === "NOT_TRACKING") return "Location sharing has ended for this case";
		return "Location was not accepted — waiting for a fresh fix";
	}
	// src/modules/ambulance.js
	var APP_VERSION = "9.0.0";
	var AUTH_KEY = "goldenhour.ambulance";
	var INSTALL_KEY = "goldenhour.installationId";
	function readAuth(storage) {
		try {
			const raw = storage.getItem(AUTH_KEY);
			const v = raw ? JSON.parse(raw) : null;
			return v && v.token ? v : null;
		} catch (_) {
			return null;
		}
	}
	function writeAuth(storage, value) {
		try {
			if (value) storage.setItem(AUTH_KEY, JSON.stringify(value));
			else storage.removeItem(AUTH_KEY);
		} catch (_) {}
	}
	/** A random id for this installation, kept for the life of the app's storage. */
	function installationId(storage, rand) {
		try {
			let id = storage.getItem(INSTALL_KEY);
			if (!id) {
				const r = rand || (() => Math.random().toString(16).slice(2));
				id = (r() + r() + r()).replace(/[^0-9a-f]/g, "").slice(0, 24).padEnd(24, "0");
				storage.setItem(INSTALL_KEY, id);
			}
			return id;
		} catch (_) {
			return null;
		}
	}
	/** Model, maker and OS from a user-agent string (Android WebView / Chrome / iOS / desktop). */
	function parseUserAgent(ua) {
		const s = String(ua || "");
		const out = {
			os: null,
			os_version: null,
			model: null,
			manufacturer: null
		};
		let m = s.match(/Android\s+([\d.]+)(?:;\s*([^;)]+))?/);
		if (m) {
			out.os = "Android";
			out.os_version = m[1];
			const model = (m[2] || "").replace(/\s+Build\/.*$/, "").trim();
			if (model && model !== "K" && !/^wv$/i.test(model)) out.model = model;
			if (out.model) {
				for (const [re, name] of [
					[/^SM-|Samsung/i, "Samsung"],
					[/^Pixel/i, "Google"],
					[/^(Redmi|Mi |POCO|M\d{4})/i, "Xiaomi"],
					[/^(CPH|OPPO)/i, "OPPO"],
					[/^(RMX|realme)/i, "realme"],
					[/^(V\d{4}|vivo)/i, "vivo"],
					[/^(moto|XT\d)/i, "Motorola"],
					[/^(ONEPLUS|[A-Z]{2}\d{4}$)/i, "OnePlus"],
					[/^Nokia/i, "Nokia"]
				]) if (re.test(out.model)) {
					out.manufacturer = name;
					break;
				}
			}
			return out;
		}
		if (m = s.match(/(iPhone|iPad).*?OS\s+([\d_]+)/)) {
			out.os = "iOS";
			out.os_version = m[2].replace(/_/g, ".");
			out.model = m[1];
			out.manufacturer = "Apple";
			return out;
		}
		if (m = s.match(/Windows NT\s+([\d.]+)/)) {
			out.os = "Windows";
			out.os_version = m[1];
			return out;
		}
		if (m = s.match(/Mac OS X\s+([\d_]+)/)) {
			out.os = "macOS";
			out.os_version = m[1].replace(/_/g, ".");
			return out;
		}
		if (/Linux/.test(s)) out.os = "Linux";
		return out;
	}
	/** What this phone is, as far as the web platform can tell. Never throws. */
	async function describeDevice(win, storage, native) {
		const nav = win && win.navigator || {};
		const ua = nav.userAgent || "";
		const p = parseUserAgent(ua);
		const scr = win && win.screen;
		const dpr = win && win.devicePixelRatio || 1;
		const out = {
			installation_id: installationId(storage),
			platform: native ? "android" : "web",
			model: p.model,
			manufacturer: p.manufacturer,
			os: p.os,
			os_version: p.os_version,
			app_version: APP_VERSION,
			webview: (ua.match(/Chrome\/([\d.]+)/) || [])[1] ? "Chrome " + ua.match(/Chrome\/([\d.]+)/)[1] : null,
			screen: scr && scr.width ? Math.round(scr.width * dpr) + "×" + Math.round(scr.height * dpr) : null,
			memory_gb: typeof nav.deviceMemory === "number" ? nav.deviceMemory : null,
			cpu_cores: typeof nav.hardwareConcurrency === "number" ? nav.hardwareConcurrency : null,
			network: nav.connection && nav.connection.effectiveType ? nav.connection.effectiveType : null,
			online: typeof nav.onLine === "boolean" ? nav.onLine : null,
			language: nav.language || null,
			user_agent: ua.slice(0, 300),
			battery_pct: null,
			charging: null,
			location_permission: null,
			screen_lock: null
		};
		try {
			const ds = native && win.Capacitor && win.Capacitor.Plugins && win.Capacitor.Plugins.DeviceSecurity;
			if (ds && ds.isSecure) {
				const r = await Promise.race([ds.isSecure(), new Promise((res) => setTimeout(() => res(null), 800))]);
				if (r && typeof r.secure === "boolean") out.screen_lock = r.secure;
			}
		} catch (_) {}
		try {
			if (nav.getBattery) {
				const b = await Promise.race([nav.getBattery(), new Promise((r) => setTimeout(() => r(null), 800))]);
				if (b) {
					out.battery_pct = Math.round(b.level * 100);
					out.charging = !!b.charging;
				}
			}
		} catch (_) {}
		try {
			if (nav.permissions && nav.permissions.query) {
				const st = await Promise.race([nav.permissions.query({ name: "geolocation" }), new Promise((r) => setTimeout(() => r(null), 800))]);
				if (st && st.state) out.location_permission = st.state;
			}
		} catch (_) {}
		return out;
	}
	async function call(fetcher, url, opts) {
		let res;
		try {
			res = await fetcher(url, opts);
		} catch (_) {
			const e = /* @__PURE__ */ new Error("Cannot reach GoldenHour. Check the signal and try again.");
			e.network = true;
			throw e;
		}
		let body = {};
		try {
			body = await res.json();
		} catch (_) {}
		if (!res.ok || body.success === false) {
			const e = new Error(body.message || "Request failed (" + res.status + ")");
			e.status = res.status;
			e.reason = body.reason;
			e.body = body;
			throw e;
		}
		return body;
	}
	var json = (method, token, body) => ({
		method,
		headers: Object.assign({ "Content-Type": "application/json" }, token ? { Authorization: "Bearer " + token } : {}),
		body: body === void 0 ? void 0 : JSON.stringify(body)
	});
	function signIn(fetcher, apiRoot, code, device) {
		return call(fetcher, apiRoot + "/auth/ambulance/pair", json("POST", null, {
			code,
			device
		}));
	}
	function heartbeat(fetcher, apiRoot, token, device) {
		return call(fetcher, apiRoot + "/ambulance/heartbeat", json("POST", token, { device }));
	}
	function saveCrew(fetcher, apiRoot, token, crew) {
		return call(fetcher, apiRoot + "/ambulance/crew", json("PUT", token, { crew }));
	}
	function signOut(fetcher, apiRoot, token) {
		return call(fetcher, apiRoot + "/ambulance/sign-out", json("POST", token, {}));
	}
	function fetchRoute(fetcher, apiRoot, caseCode, crewToken) {
		return call(fetcher, apiRoot + "/requests/" + encodeURIComponent(caseCode) + "/route", { headers: { "X-Crew-Token": crewToken || "" } });
	}
	/** Nobody accepted: the nearest government hospital (never one that declined). */
	function fetchFallback(fetcher, apiRoot, caseCode, crewToken, here, hospitalId) {
		const q = [];
		if (here && here.lat != null && here.lng != null) q.push("lat=" + encodeURIComponent(here.lat), "lng=" + encodeURIComponent(here.lng));
		if (hospitalId != null) q.push("hospital_id=" + encodeURIComponent(hospitalId));
		return call(fetcher, apiRoot + "/requests/" + encodeURIComponent(caseCode) + "/fallback" + (q.length ? "?" + q.join("&") : ""), { headers: { "X-Crew-Token": crewToken || "" } });
	}
	/** The crew diverts an accepted case: offered to the other hospitals nearby. */
	function sendDivert(fetcher, apiRoot, caseCode, crewToken, reason, note) {
		return call(fetcher, apiRoot + "/requests/" + encodeURIComponent(caseCode) + "/divert", {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"X-Crew-Token": crewToken || ""
			},
			body: JSON.stringify({
				reason,
				note: note || null
			})
		});
	}
	function fetchNearbyCapacity(fetcher, apiRoot, token, here, radiusKm) {
		return call(fetcher, apiRoot + "/ambulance/nearby-capacity?lat=" + encodeURIComponent(here.lat) + "&lng=" + encodeURIComponent(here.lng) + "&radius_km=" + (radiusKm || 20), { headers: { Authorization: "Bearer " + token } });
	}
	var crewPost = (fetcher, url, crewToken, body) => call(fetcher, url, {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			"X-Crew-Token": crewToken || ""
		},
		body: JSON.stringify(body)
	});
	function sendCaseMessage(fetcher, apiRoot, caseCode, crewToken, text) {
		return crewPost(fetcher, apiRoot + "/requests/" + encodeURIComponent(caseCode) + "/message", crewToken, { text });
	}
	/** The crew takes back an alert no hospital has accepted yet. */
	function cancelAlert(fetcher, apiRoot, caseCode, crewToken) {
		return crewPost(fetcher, apiRoot + "/requests/" + encodeURIComponent(caseCode) + "/cancel", crewToken, {});
	}
	/** v10: short-lived video-call relay credentials for this case's crew. */
	function fetchIce(fetcher, apiRoot, caseCode, crewToken) {
		return call(fetcher, apiRoot + "/requests/" + encodeURIComponent(caseCode) + "/ice", { headers: { "X-Crew-Token": crewToken || "" } });
	}
	/** v10: a green-corridor link and the traffic-control contacts for the area. */
	function requestCorridor(fetcher, apiRoot, caseCode, crewToken) {
		return crewPost(fetcher, apiRoot + "/requests/" + encodeURIComponent(caseCode) + "/corridor", crewToken, {});
	}
	/** v10: open mass-casualty incidents near the ambulance, nearest first. */
	function fetchIncidents(fetcher, apiRoot, token, here) {
		const q = here && here.lat != null ? "?lat=" + encodeURIComponent(here.lat) + "&lng=" + encodeURIComponent(here.lng) : "";
		return call(fetcher, apiRoot + "/ambulance/incidents" + q, { headers: { Authorization: "Bearer " + token } });
	}
	/** v10: the crew's signature on the handover, once the patient has arrived. */
	function signHandover(fetcher, apiRoot, caseCode, crewToken, sig) {
		return crewPost(fetcher, apiRoot + "/requests/" + encodeURIComponent(caseCode) + "/sign", crewToken, sig);
	}
	/** A five-minute link to the signed handover PDF, for the phone's own viewer. */
	function handoverPdfLink(fetcher, apiRoot, caseCode, crewToken) {
		return crewPost(fetcher, apiRoot + "/requests/" + encodeURIComponent(caseCode) + "/handover-pdf/link", crewToken, {});
	}
	function setCrewCheck(fetcher, apiRoot, caseCode, crewToken, item, done) {
		return crewPost(fetcher, apiRoot + "/requests/" + encodeURIComponent(caseCode) + "/checklist", crewToken, {
			item,
			done
		});
	}
	/** Google Maps turn-by-turn to a point (opens the Maps app on a phone). */
	function mapsUrl(lat, lng) {
		return "https://www.google.com/maps/dir/?api=1&destination=" + lat + "," + lng + "&travelmode=driving&dir_action=navigate";
	}
	/** A server answer that means "this phone is no longer signed in". */
	function isSignedOut(err) {
		return !!err && (err.reason === "AMBULANCE_SIGN_IN" || err.reason === "AMBULANCE_DISABLED");
	}
	function metres(a, b) {
		if (!a || !b) return null;
		const R = 6371e3, r = Math.PI / 180;
		const dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
		const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
		return 2 * R * Math.asin(Math.sqrt(h));
	}
	/**
	* The next instruction from where the ambulance is: the first maneuver after
	* the one nearest to it (or that one, if it is still ahead).
	* @returns {{index, step, metres}|null}
	*/
	function nextStep(steps, here) {
		const list = (steps || []).filter((s) => s && s.at);
		if (!list.length || !here) return null;
		let best = 0, bestD = 1e400;
		list.forEach((s, i) => {
			const d = metres(here, s.at);
			if (d < bestD) {
				bestD = d;
				best = i;
			}
		});
		let i = best;
		if (list[i].type === "depart" || bestD < 30) i = Math.min(best + 1, list.length - 1);
		return {
			index: i,
			step: list[i],
			metres: Math.round(metres(here, list[i].at))
		};
	}
	function formatDistance(m) {
		if (m == null || !Number.isFinite(m)) return "—";
		if (m < 1e3) return (m < 100 ? Math.max(10, Math.round(m / 10) * 10) : Math.round(m / 50) * 50) + " m";
		return (m / 1e3).toFixed(m < 1e4 ? 1 : 0) + " km";
	}
	// src/modules/coord.js
	/** face: bool; armGrade/speechGrade: 1|2 (used only when arm/speech is yes); eye, neglect: 0–2 */
	function fastEdScore(a) {
		const x = a || {};
		const g = (v, max) => Math.max(0, Math.min(max, Number(v) || 0));
		return (x.face ? 1 : 0) + (x.arm ? g(x.armGrade || 1, 2) : 0) + (x.speech ? g(x.speechGrade || 1, 2) : 0) + g(x.eye, 2) + g(x.neglect, 2);
	}
	function strokeVerdict(score, onsetHours) {
		const onset = onsetHours === "" || onsetHours == null ? null : Number(onsetHours);
		if (score >= 4) return {
			level: "critical",
			text: "FAST-ED " + score + " / 9 — large-vessel stroke likely. Only hospitals that can remove a clot are alerted (if any are in range)."
		};
		if (onset != null && Number.isFinite(onset) && onset <= 4.5) return {
			level: "caution",
			text: "FAST-ED " + score + " / 9 — within 4.5 h of onset: stroke-ready hospitals (clot-busting drugs) are alerted."
		};
		return {
			level: "muted",
			text: "FAST-ED " + score + " / 9" + (onset != null && onset > 4.5 ? " — over 4.5 h since onset." : ".")
		};
	}
	function cardiacVerdict(stemi, rosc) {
		if (stemi === "yes") return {
			level: "critical",
			text: "STEMI — only hospitals with a 24×7 cath lab are alerted (if any are in range)."
		};
		if (rosc) return {
			level: "critical",
			text: "Pulse back after arrest — cath-lab hospitals are alerted (if any are in range)."
		};
		return {
			level: "muted",
			text: stemi === "no" ? "No STEMI on the ECG — every hospital in range is alerted." : "Do a 12-lead ECG if you can: a STEMI changes where you go."
		};
	}
	function traumaVerdict(criteria, burnsPercent) {
		const n = (criteria || []).length;
		const burns = burnsPercent === "" || burnsPercent == null ? null : Number(burnsPercent);
		const bits = [];
		if (n) bits.push("Major trauma (" + n + ") — trauma centres");
		if (burns != null && burns > 20) bits.push("burns over 20 % — burns unit");
		return bits.length ? {
			level: "critical",
			text: bits.join(" + ") + " are alerted (if any are in range)."
		} : {
			level: "muted",
			text: "No major-trauma sign ticked — every hospital in range is alerted."
		};
	}
	/** The screen the server wants, or null. */
	function buildScreen(category, f) {
		const x = f || {};
		if (category === "STROKE") return {
			kind: "stroke",
			facial_palsy: x.face ? 1 : 0,
			arm_weakness: x.arm ? Number(x.armGrade) || 1 : 0,
			speech: x.speech ? Number(x.speechGrade) || 1 : 0,
			eye_deviation: Number(x.eye) || 0,
			denial_neglect: Number(x.neglect) || 0,
			onset_hours: x.onsetHours === "" || x.onsetHours == null ? null : Number(x.onsetHours)
		};
		if (category === "CARDIAC") return {
			kind: "cardiac",
			stemi_on_ecg: x.stemi === "yes" ? true : x.stemi === "no" ? false : null,
			rosc: !!x.rosc,
			chest_pain: !!x.chestPain
		};
		if (category === "TRAUMA") {
			const burns = x.burns === "" || x.burns == null ? null : Number(x.burns);
			return {
				kind: "trauma",
				criteria: (x.criteria || []).slice(),
				burns_percent: Number.isFinite(burns) ? burns : null
			};
		}
		return null;
	}
	var WORDS = {
		zero: 0,
		one: 1,
		two: 2,
		three: 3,
		four: 4,
		five: 5,
		six: 6,
		seven: 7,
		eight: 8,
		nine: 9,
		ten: 10
	};
	function parseSpokenVitals(text) {
		const t = String(text || "").toLowerCase().replace(/\b(zero|one|two|three|four|five|six|seven|eight|nine|ten)\b/g, (w) => String(WORDS[w])).replace(/,/g, " ");
		const out = {};
		const grab = (re, key, min, max) => {
			const m = re.exec(t);
			if (m) {
				const n = Number(m[1]);
				if (Number.isFinite(n) && n >= min && n <= max) out[key] = n;
			}
		};
		const bp = /(?:bp|b\.p\.|blood pressure|pressure)\D{0,12}(\d{2,3})\s*(?:\/|over|by|upon)\s*(\d{2,3})/.exec(t);
		if (bp) {
			out.systolic_bp = Number(bp[1]);
			out.diastolic_bp = Number(bp[2]);
		} else grab(/(?:bp|blood pressure|systolic)\D{0,12}(\d{2,3})/, "systolic_bp", 40, 300);
		grab(/(?:pulse|heart rate|hr|heart)\D{0,10}(\d{2,3})/, "heart_rate", 20, 300);
		grab(/(?:resp(?:iratory)?(?: rate)?|rr|breathing)\D{0,10}(\d{1,2})/, "resp_rate", 4, 80);
		grab(/(?:sats?|saturation|spo2|sp o2|oxygen|o2)\D{0,10}(\d{2,3})/, "spo2", 50, 100);
		grab(/(?:sugar|glucose|grbs|cbg|rbs)\D{0,10}(\d{2,3})/, "glucose", 10, 900);
		return out;
	}
	var TREATMENT_LABELS = {
		oxygen: "Oxygen",
		iv_access: "IV access",
		iv_fluids: "IV fluids",
		cpr: "CPR",
		defib: "Defibrillation",
		airway: "Airway adjunct",
		c_collar: "C-collar",
		splint: "Splint",
		tourniquet: "Tourniquet",
		dressing: "Pressure dressing",
		aspirin: "Aspirin",
		nitrate: "GTN",
		glucose: "Glucose given",
		nebuliser: "Nebuliser",
		pain_relief: "Pain relief",
		adrenaline: "Adrenaline"
	};
	function agoText(min) {
		const m = Number(min);
		if (!Number.isFinite(m)) return null;
		if (m <= 5) return "Just now";
		if (m < 60) return m + " min ago";
		return (m % 60 ? (m / 60).toFixed(1) : m / 60) + " h ago";
	}
	/** [[letter, title, text]] for the read-out at the door. */
	function atmistRows(p, caseLabel, ageText) {
		const x = p || {};
		const h = x.handover || {};
		const v = x.vitals || {};
		const vit = [];
		if (v.systolic_bp != null) vit.push("BP " + v.systolic_bp + (v.diastolic_bp != null ? "/" + v.diastolic_bp : ""));
		if (v.heart_rate != null) vit.push("HR " + v.heart_rate);
		if (v.resp_rate != null) vit.push("RR " + v.resp_rate);
		if (v.spo2 != null) vit.push("SpO₂ " + v.spo2 + "%");
		if (v.glucose != null) vit.push("Glucose " + v.glucose);
		if (x.consciousness) vit.push(x.consciousness);
		return [
			[
				"A",
				"Age",
				[ageText, {
					M: "male",
					F: "female",
					O: "other"
				}[x.gender] || null].filter(Boolean).join(", ") || "Not known"
			],
			[
				"T",
				"Time",
				agoText(h.minutes_ago) || "Not recorded"
			],
			[
				"M",
				"Mechanism",
				h.mechanism || caseLabel || "Not recorded"
			],
			[
				"I",
				"Injuries / illness",
				h.injuries || "Not recorded"
			],
			[
				"S",
				"Signs",
				vit.join(" · ") || "Not measured"
			],
			[
				"T",
				"Treatment",
				(h.treatment || []).map((t) => TREATMENT_LABELS[t] || t).join(", ") || "None"
			]
		];
	}
	function tickerItem(h) {
		if (!h) return "";
		if (h.diversion) return h.name + " · " + h.distance_km + " km · ON DIVERSION";
		if (h.stale || h.resus_beds == null) return h.name + " · " + h.distance_km + " km · beds not reported";
		return h.name + " · " + h.distance_km + " km · " + h.resus_beds + " bed" + (h.resus_beds === 1 ? "" : "s") + " · " + h.ventilators + " ventilator" + (h.ventilators === 1 ? "" : "s");
	}
	function tickerTone(h) {
		return h.diversion ? "bad" : h.stale || h.resus_beds == null ? "unknown" : h.resus_beds > 0 ? "good" : "full";
	}
	function familySms(hospital, caseCode) {
		const h = hospital || {};
		const where = h.lat != null && h.lng != null ? " Map: https://maps.google.com/?q=" + h.lat + "," + h.lng : "";
		return "GoldenHour ambulance: your family member is being taken to " + (h.name || "hospital") + "." + (h.phone ? " ER phone: " + h.phone + "." : "") + where + (caseCode ? " Ref " + caseCode : "");
	}
	function smsHref(phone, body) {
		const p = String(phone || "").replace(/[^\d+]/g, "");
		return p ? "sms:" + p + "?body=" + encodeURIComponent(body) : null;
	}
	function sameLocalDay(a, b) {
		const x = new Date(a), y = new Date(b || Date.now());
		return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate();
	}
	// node_modules/@capacitor-community/speech-recognition/dist/esm/web.js
	var web_exports$1 = /* @__PURE__ */ __exportAll({
		SpeechRecognition: () => SpeechRecognition$1,
		SpeechRecognitionWeb: () => SpeechRecognitionWeb
	});
	var SpeechRecognitionWeb, SpeechRecognition$1;
	var init_web$1 = __esmMin((() => {
		init_dist();
		SpeechRecognitionWeb = class extends WebPlugin {
			available() {
				throw this.unimplemented("Method not implemented on web.");
			}
			start(_options) {
				throw this.unimplemented("Method not implemented on web.");
			}
			stop() {
				throw this.unimplemented("Method not implemented on web.");
			}
			getSupportedLanguages() {
				throw this.unimplemented("Method not implemented on web.");
			}
			hasPermission() {
				throw this.unimplemented("Method not implemented on web.");
			}
			isListening() {
				throw this.unimplemented("Method not implemented on web.");
			}
			requestPermission() {
				throw this.unimplemented("Method not implemented on web.");
			}
			checkPermissions() {
				throw this.unimplemented("Method not implemented on web.");
			}
			requestPermissions() {
				throw this.unimplemented("Method not implemented on web.");
			}
		};
		SpeechRecognition$1 = new SpeechRecognitionWeb();
	}));
	// node_modules/@capacitor-community/speech-recognition/dist/esm/index.js
	init_dist();
	var SpeechRecognition = registerPlugin("SpeechRecognition", { web: () => __vitePreload(() => Promise.resolve().then(() => (init_web$1(), web_exports$1)).then((m) => new m.SpeechRecognitionWeb()), void 0, {}.url) });
	// node_modules/@capacitor-community/bluetooth-le/dist/esm/definitions.js
	/**
	* Android scan mode
	*/
	var ScanMode;
	(function(ScanMode) {
		/**
		* Perform Bluetooth LE scan in low power mode. This mode is enforced if the scanning application is not in foreground.
		* https://developer.android.com/reference/android/bluetooth/le/ScanSettings#SCAN_MODE_LOW_POWER
		*/
		ScanMode[ScanMode["SCAN_MODE_LOW_POWER"] = 0] = "SCAN_MODE_LOW_POWER";
		/**
		* Perform Bluetooth LE scan in balanced power mode. (default) Scan results are returned at a rate that provides a good trade-off between scan frequency and power consumption.
		* https://developer.android.com/reference/android/bluetooth/le/ScanSettings#SCAN_MODE_BALANCED
		*/
		ScanMode[ScanMode["SCAN_MODE_BALANCED"] = 1] = "SCAN_MODE_BALANCED";
		/**
		* Scan using highest duty cycle. It's recommended to only use this mode when the application is running in the foreground.
		* https://developer.android.com/reference/android/bluetooth/le/ScanSettings#SCAN_MODE_LOW_LATENCY
		*/
		ScanMode[ScanMode["SCAN_MODE_LOW_LATENCY"] = 2] = "SCAN_MODE_LOW_LATENCY";
	})(ScanMode || (ScanMode = {}));
	/**
	* Android scan PHY. Mirrors `android.bluetooth.BluetoothDevice.PHY_LE_1M`, `PHY_LE_2M` and
	* `PHY_LE_CODED`, plus `android.bluetooth.le.ScanSettings.PHY_LE_ALL_SUPPORTED`.
	* https://developer.android.com/reference/android/bluetooth/BluetoothDevice
	*/
	var ScanPhy;
	(function(ScanPhy) {
		/**
		* Bluetooth LE 1M PHY.
		*/
		ScanPhy[ScanPhy["PHY_LE_1M"] = 1] = "PHY_LE_1M";
		/**
		* Bluetooth LE 2M PHY.
		*/
		ScanPhy[ScanPhy["PHY_LE_2M"] = 2] = "PHY_LE_2M";
		/**
		* Bluetooth LE Coded PHY.
		*/
		ScanPhy[ScanPhy["PHY_LE_CODED"] = 3] = "PHY_LE_CODED";
		/**
		* All supported PHYs.
		*/
		ScanPhy[ScanPhy["PHY_LE_ALL_SUPPORTED"] = 255] = "PHY_LE_ALL_SUPPORTED";
	})(ScanPhy || (ScanPhy = {}));
	/**
	* Android connection priority used in `requestConnectionPriority`
	*/
	var ConnectionPriority;
	(function(ConnectionPriority) {
		/**
		* Use the connection parameters recommended by the Bluetooth SIG. This is the default value if no connection parameter update is requested.
		* https://developer.android.com/reference/android/bluetooth/BluetoothGatt#CONNECTION_PRIORITY_BALANCED
		*/
		ConnectionPriority[ConnectionPriority["CONNECTION_PRIORITY_BALANCED"] = 0] = "CONNECTION_PRIORITY_BALANCED";
		/**
		* Request a high priority, low latency connection. An application should only request high priority connection parameters to transfer large amounts of data over LE quickly. Once the transfer is complete, the application should request CONNECTION_PRIORITY_BALANCED connection parameters to reduce energy use.
		* https://developer.android.com/reference/android/bluetooth/BluetoothGatt#CONNECTION_PRIORITY_HIGH
		*/
		ConnectionPriority[ConnectionPriority["CONNECTION_PRIORITY_HIGH"] = 1] = "CONNECTION_PRIORITY_HIGH";
		/**
		* Request low power, reduced data rate connection parameters.
		* https://developer.android.com/reference/android/bluetooth/BluetoothGatt#CONNECTION_PRIORITY_LOW_POWER
		*/
		ConnectionPriority[ConnectionPriority["CONNECTION_PRIORITY_LOW_POWER"] = 2] = "CONNECTION_PRIORITY_LOW_POWER";
	})(ConnectionPriority || (ConnectionPriority = {}));
	// node_modules/@capacitor-community/bluetooth-le/dist/esm/conversion.js
	/**
	* Convert an array of numbers into a DataView.
	*/
	function numbersToDataView(value) {
		return new DataView(Uint8Array.from(value).buffer);
	}
	/**
	* Convert a DataView into an array of numbers.
	*/
	function dataViewToNumbers(value) {
		return Array.from(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
	}
	/**
	* Convert a 16 bit UUID into a 128 bit UUID string
	* @param value number, e.g. 0x180d
	* @return string, e.g. '0000180d-0000-1000-8000-00805f9b34fb'
	*/
	function numberToUUID(value) {
		return `0000${value.toString(16).padStart(4, "0")}-0000-1000-8000-00805f9b34fb`;
	}
	/**
	* Convert a string of hex into a DataView of raw bytes.
	* Note: characters other than [0-9a-fA-F] are ignored
	* @param hex string of values, e.g. "00 01 02" or "000102"
	* @return DataView of raw bytes
	*/
	function hexStringToDataView(hex) {
		const bin = [];
		let i, c, isEmpty = 1, buffer = 0;
		for (i = 0; i < hex.length; i++) {
			c = hex.charCodeAt(i);
			if (c > 47 && c < 58 || c > 64 && c < 71 || c > 96 && c < 103) {
				buffer = buffer << 4 ^ (c > 64 ? c + 9 : c) & 15;
				if (isEmpty ^= 1) bin.push(buffer & 255);
			}
		}
		return numbersToDataView(bin);
	}
	function dataViewToHexString(value) {
		return dataViewToNumbers(value).map((n) => {
			let s = n.toString(16);
			if (s.length == 1) s = "0" + s;
			return s;
		}).join("");
	}
	function webUUIDToString(uuid) {
		if (typeof uuid === "string") return uuid;
		else if (typeof uuid === "number") return numberToUUID(uuid);
		else throw new Error("Invalid UUID");
	}
	function mapToObject(map) {
		const obj = {};
		if (!map) return;
		map.forEach((value, key) => {
			obj[key.toString()] = value;
		});
		return obj;
	}
	/**
	* Convert Data or Uint8Array to Uint8Array.
	* @param value DataView, Uint8Array, or undefined
	* @return Uint8Array or undefined
	*/
	function toUint8Array(value) {
		if (value === void 0) return;
		if (typeof value === "string") {
			const dataView = hexStringToDataView(value);
			return new Uint8Array(dataView.buffer, dataView.byteOffset, dataView.byteLength);
		}
		if (value instanceof DataView) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
		return value;
	}
	/**
	* Convert Data, Uint8Array, or string to hex string.
	* @param value DataView, Uint8Array, or undefined
	* @return hex string or undefined
	*/
	function toHexString(value) {
		if (value === void 0) return;
		if (value instanceof DataView) return dataViewToHexString(value);
		return dataViewToHexString(new DataView(value.buffer, value.byteOffset, value.byteLength));
	}
	/**
	* Convert a DataView to a DataView backed by an ArrayBuffer.
	* If the DataView is backed by a SharedArrayBuffer, this creates a copy.
	* Otherwise, returns the original DataView.
	* @param value DataView to convert
	* @return DataView backed by ArrayBuffer
	*/
	function toArrayBufferDataView(value) {
		if (typeof SharedArrayBuffer !== "undefined" && value.buffer instanceof SharedArrayBuffer) {
			const buffer = new Uint8Array(value.buffer, value.byteOffset, value.byteLength).slice().buffer;
			return new DataView(buffer);
		}
		return value;
	}
	// node_modules/@capacitor-community/bluetooth-le/dist/esm/timeout.js
	async function runWithTimeout(promise, time, exception) {
		let timer;
		return Promise.race([promise, new Promise((_, reject) => {
			timer = setTimeout(() => reject(exception), time);
		})]).finally(() => clearTimeout(timer));
	}
	// node_modules/@capacitor-community/bluetooth-le/dist/esm/web.js
	var web_exports = /* @__PURE__ */ __exportAll({ BluetoothLeWeb: () => BluetoothLeWeb });
	var BluetoothLeWeb;
	var init_web = __esmMin((() => {
		init_dist();
		BluetoothLeWeb = class extends WebPlugin {
			constructor() {
				super(...arguments);
				this.deviceMap = /* @__PURE__ */ new Map();
				this.discoveredDevices = /* @__PURE__ */ new Map();
				this.scan = null;
				this.DEFAULT_CONNECTION_TIMEOUT = 1e4;
				this.onAdvertisementReceivedCallback = this.onAdvertisementReceived.bind(this);
				this.onDisconnectedCallback = this.onDisconnected.bind(this);
				this.onCharacteristicValueChangedCallback = this.onCharacteristicValueChanged.bind(this);
			}
			async initialize() {
				if (typeof navigator === "undefined" || !navigator.bluetooth) throw this.unavailable("Web Bluetooth API not available in this browser.");
				if (!await navigator.bluetooth.getAvailability()) throw this.unavailable("No Bluetooth radio available.");
			}
			async isEnabled() {
				return { value: true };
			}
			async requestEnable() {
				throw this.unavailable("requestEnable is not available on web.");
			}
			async enable() {
				throw this.unavailable("enable is not available on web.");
			}
			async disable() {
				throw this.unavailable("disable is not available on web.");
			}
			async startEnabledNotifications() {}
			async stopEnabledNotifications() {}
			async isLocationEnabled() {
				throw this.unavailable("isLocationEnabled is not available on web.");
			}
			async openLocationSettings() {
				throw this.unavailable("openLocationSettings is not available on web.");
			}
			async openBluetoothSettings() {
				throw this.unavailable("openBluetoothSettings is not available on web.");
			}
			async openAppSettings() {
				throw this.unavailable("openAppSettings is not available on web.");
			}
			async setDisplayStrings() {}
			async requestDevice(options) {
				const filters = this.getFilters(options);
				const device = await navigator.bluetooth.requestDevice({
					filters: filters.length ? filters : void 0,
					optionalServices: options === null || options === void 0 ? void 0 : options.optionalServices,
					acceptAllDevices: filters.length === 0
				});
				this.deviceMap.set(device.id, device);
				return this.getBleDevice(device);
			}
			async requestLEScan(options) {
				this.requestBleDeviceOptions = options;
				const filters = this.getFilters(options);
				await this.stopLEScan();
				this.discoveredDevices = /* @__PURE__ */ new Map();
				navigator.bluetooth.removeEventListener("advertisementreceived", this.onAdvertisementReceivedCallback);
				navigator.bluetooth.addEventListener("advertisementreceived", this.onAdvertisementReceivedCallback);
				this.scan = await navigator.bluetooth.requestLEScan({
					filters: filters.length ? filters : void 0,
					acceptAllAdvertisements: filters.length === 0,
					keepRepeatedDevices: options === null || options === void 0 ? void 0 : options.allowDuplicates
				});
			}
			onAdvertisementReceived(event) {
				var _a, _b, _c;
				const deviceId = event.device.id;
				this.deviceMap.set(deviceId, event.device);
				const isNew = !this.discoveredDevices.has(deviceId);
				if (((_a = this.requestBleDeviceOptions) === null || _a === void 0 ? void 0 : _a.serviceData) && !this.matchesServiceDataFilter(event)) return;
				if (isNew || ((_b = this.requestBleDeviceOptions) === null || _b === void 0 ? void 0 : _b.allowDuplicates)) {
					this.discoveredDevices.set(deviceId, true);
					const device = this.getBleDevice(event.device);
					const result = {
						device,
						localName: device.name,
						rssi: event.rssi,
						txPower: event.txPower,
						manufacturerData: mapToObject(event.manufacturerData),
						serviceData: mapToObject(event.serviceData),
						uuids: (_c = event.uuids) === null || _c === void 0 ? void 0 : _c.map(webUUIDToString)
					};
					this.notifyListeners("onScanResult", result);
				}
			}
			async stopLEScan() {
				var _a;
				if ((_a = this.scan) === null || _a === void 0 ? void 0 : _a.active) this.scan.stop();
				this.scan = null;
			}
			async getDevices(options) {
				return { devices: (await navigator.bluetooth.getDevices()).filter((device) => options.deviceIds.includes(device.id)).map((device) => {
					this.deviceMap.set(device.id, device);
					return this.getBleDevice(device);
				}) };
			}
			async getConnectedDevices(_options) {
				return { devices: (await navigator.bluetooth.getDevices()).filter((device) => {
					var _a;
					return (_a = device.gatt) === null || _a === void 0 ? void 0 : _a.connected;
				}).map((device) => {
					this.deviceMap.set(device.id, device);
					return this.getBleDevice(device);
				}) };
			}
			async getBondedDevices() {
				return {};
			}
			async connect(options) {
				var _a, _b;
				const device = this.getDeviceFromMap(options.deviceId);
				device.removeEventListener("gattserverdisconnected", this.onDisconnectedCallback);
				device.addEventListener("gattserverdisconnected", this.onDisconnectedCallback);
				const timeoutError = Symbol();
				if (device.gatt === void 0) throw new Error("No gatt server available.");
				try {
					const timeout = (_a = options.timeout) !== null && _a !== void 0 ? _a : this.DEFAULT_CONNECTION_TIMEOUT;
					await runWithTimeout(device.gatt.connect(), timeout, timeoutError);
				} catch (error) {
					await ((_b = device.gatt) === null || _b === void 0 ? void 0 : _b.disconnect());
					if (error === timeoutError) throw new Error("Connection timeout");
					else throw error;
				}
			}
			onDisconnected(event) {
				const key = `disconnected|${event.target.id}`;
				this.notifyListeners(key, null);
			}
			async createBond(_options) {
				throw this.unavailable("createBond is not available on web.");
			}
			async isBonded(_options) {
				throw this.unavailable("isBonded is not available on web.");
			}
			async disconnect(options) {
				var _a;
				(_a = this.getDeviceFromMap(options.deviceId).gatt) === null || _a === void 0 || _a.disconnect();
			}
			async getServices(options) {
				var _a, _b;
				const services = (_b = await ((_a = this.getDeviceFromMap(options.deviceId).gatt) === null || _a === void 0 ? void 0 : _a.getPrimaryServices())) !== null && _b !== void 0 ? _b : [];
				const bleServices = [];
				for (const service of services) {
					const characteristics = await service.getCharacteristics();
					const bleCharacteristics = [];
					for (const characteristic of characteristics) bleCharacteristics.push({
						uuid: characteristic.uuid,
						properties: this.getProperties(characteristic),
						descriptors: await this.getDescriptors(characteristic)
					});
					bleServices.push({
						uuid: service.uuid,
						characteristics: bleCharacteristics
					});
				}
				return { services: bleServices };
			}
			async getDescriptors(characteristic) {
				try {
					return (await characteristic.getDescriptors()).map((descriptor) => ({ uuid: descriptor.uuid }));
				} catch (_a) {
					return [];
				}
			}
			getProperties(characteristic) {
				return {
					broadcast: characteristic.properties.broadcast,
					read: characteristic.properties.read,
					writeWithoutResponse: characteristic.properties.writeWithoutResponse,
					write: characteristic.properties.write,
					notify: characteristic.properties.notify,
					indicate: characteristic.properties.indicate,
					authenticatedSignedWrites: characteristic.properties.authenticatedSignedWrites,
					reliableWrite: characteristic.properties.reliableWrite,
					writableAuxiliaries: characteristic.properties.writableAuxiliaries
				};
			}
			async getCharacteristic(options) {
				var _a;
				const service = await ((_a = this.getDeviceFromMap(options.deviceId).gatt) === null || _a === void 0 ? void 0 : _a.getPrimaryService(options === null || options === void 0 ? void 0 : options.service));
				return service === null || service === void 0 ? void 0 : service.getCharacteristic(options === null || options === void 0 ? void 0 : options.characteristic);
			}
			async getDescriptor(options) {
				const characteristic = await this.getCharacteristic(options);
				return characteristic === null || characteristic === void 0 ? void 0 : characteristic.getDescriptor(options === null || options === void 0 ? void 0 : options.descriptor);
			}
			async discoverServices(_options) {
				throw this.unavailable("discoverServices is not available on web.");
			}
			async getMtu(_options) {
				throw this.unavailable("getMtu is not available on web.");
			}
			async requestConnectionPriority(_options) {
				throw this.unavailable("requestConnectionPriority is not available on web.");
			}
			async readRssi(_options) {
				throw this.unavailable("readRssi is not available on web.");
			}
			async read(options) {
				const characteristic = await this.getCharacteristic(options);
				return { value: await (characteristic === null || characteristic === void 0 ? void 0 : characteristic.readValue()) };
			}
			async write(options) {
				const characteristic = await this.getCharacteristic(options);
				let dataView;
				if (typeof options.value === "string") dataView = hexStringToDataView(options.value);
				else dataView = options.value;
				await (characteristic === null || characteristic === void 0 ? void 0 : characteristic.writeValueWithResponse(toArrayBufferDataView(dataView)));
			}
			async writeWithoutResponse(options) {
				const characteristic = await this.getCharacteristic(options);
				let dataView;
				if (typeof options.value === "string") dataView = hexStringToDataView(options.value);
				else dataView = options.value;
				await (characteristic === null || characteristic === void 0 ? void 0 : characteristic.writeValueWithoutResponse(toArrayBufferDataView(dataView)));
			}
			async readDescriptor(options) {
				const descriptor = await this.getDescriptor(options);
				return { value: await (descriptor === null || descriptor === void 0 ? void 0 : descriptor.readValue()) };
			}
			async writeDescriptor(options) {
				const descriptor = await this.getDescriptor(options);
				let dataView;
				if (typeof options.value === "string") dataView = hexStringToDataView(options.value);
				else dataView = options.value;
				await (descriptor === null || descriptor === void 0 ? void 0 : descriptor.writeValue(toArrayBufferDataView(dataView)));
			}
			async startNotifications(options) {
				const characteristic = await this.getCharacteristic(options);
				characteristic === null || characteristic === void 0 || characteristic.removeEventListener("characteristicvaluechanged", this.onCharacteristicValueChangedCallback);
				characteristic === null || characteristic === void 0 || characteristic.addEventListener("characteristicvaluechanged", this.onCharacteristicValueChangedCallback);
				await (characteristic === null || characteristic === void 0 ? void 0 : characteristic.startNotifications());
			}
			onCharacteristicValueChanged(event) {
				var _a, _b;
				const characteristic = event.target;
				const key = `notification|${(_a = characteristic.service) === null || _a === void 0 ? void 0 : _a.device.id}|${(_b = characteristic.service) === null || _b === void 0 ? void 0 : _b.uuid}|${characteristic.uuid}`;
				this.notifyListeners(key, { value: characteristic.value });
			}
			async stopNotifications(options) {
				const characteristic = await this.getCharacteristic(options);
				await (characteristic === null || characteristic === void 0 ? void 0 : characteristic.stopNotifications());
			}
			getFilters(options) {
				var _a, _b;
				const filters = [];
				for (const service of (_a = options === null || options === void 0 ? void 0 : options.services) !== null && _a !== void 0 ? _a : []) filters.push({
					services: [service],
					name: options === null || options === void 0 ? void 0 : options.name,
					namePrefix: options === null || options === void 0 ? void 0 : options.namePrefix
				});
				if (((options === null || options === void 0 ? void 0 : options.name) || (options === null || options === void 0 ? void 0 : options.namePrefix)) && filters.length === 0) filters.push({
					name: options.name,
					namePrefix: options.namePrefix
				});
				for (const manufacturerData of (_b = options === null || options === void 0 ? void 0 : options.manufacturerData) !== null && _b !== void 0 ? _b : []) filters.push({ manufacturerData: [manufacturerData] });
				return filters;
			}
			matchesServiceDataFilter(event) {
				var _a;
				const filters = (_a = this.requestBleDeviceOptions) === null || _a === void 0 ? void 0 : _a.serviceData;
				if (!filters || filters.length === 0) return true;
				if (!event.serviceData) return false;
				for (const filter of filters) {
					const serviceData = event.serviceData.get(filter.serviceUuid);
					if (!serviceData) continue;
					if (!filter.dataPrefix) return true;
					const data = new Uint8Array(serviceData.buffer);
					const prefixView = filter.dataPrefix;
					if (data.length < prefixView.byteLength) continue;
					if (filter.mask) {
						const maskView = filter.mask;
						let matches = true;
						for (let i = 0; i < prefixView.byteLength; i++) if ((data[i] & maskView.getUint8(i)) !== (prefixView.getUint8(i) & maskView.getUint8(i))) {
							matches = false;
							break;
						}
						if (matches) return true;
					} else {
						let matches = true;
						for (let i = 0; i < prefixView.byteLength; i++) if (data[i] !== prefixView.getUint8(i)) {
							matches = false;
							break;
						}
						if (matches) return true;
					}
				}
				return false;
			}
			getDeviceFromMap(deviceId) {
				const device = this.deviceMap.get(deviceId);
				if (device === void 0) throw new Error("Device not found. Call \"requestDevice\", \"requestLEScan\" or \"getDevices\" first.");
				return device;
			}
			getBleDevice(device) {
				var _a;
				return {
					deviceId: device.id,
					name: (_a = device.name) !== null && _a !== void 0 ? _a : void 0
				};
			}
		};
	}));
	// node_modules/@capacitor-community/bluetooth-le/dist/esm/plugin.js
	init_dist();
	var BluetoothLe = registerPlugin("BluetoothLe", { web: () => __vitePreload(() => Promise.resolve().then(() => (init_web(), web_exports)).then((m) => new m.BluetoothLeWeb()), void 0, {}.url) });
	// node_modules/@capacitor-community/bluetooth-le/dist/esm/queue.js
	var makeQueue = () => {
		let currentTask = Promise.resolve();
		return (fn) => new Promise((resolve, reject) => {
			currentTask = currentTask.then(() => fn()).then(resolve).catch(reject);
		});
	};
	function getQueue(enabled) {
		if (enabled) return makeQueue();
		return (fn) => fn();
	}
	// node_modules/@capacitor-community/bluetooth-le/dist/esm/validators.js
	function parseUUID(uuid) {
		if (typeof uuid !== "string") throw new Error(`Invalid UUID type ${typeof uuid}. Expected string.`);
		uuid = uuid.toLowerCase();
		if (!(uuid.search(/^[0-9a-f]{8}\b-[0-9a-f]{4}\b-[0-9a-f]{4}\b-[0-9a-f]{4}\b-[0-9a-f]{12}$/) >= 0)) throw new Error(`Invalid UUID format ${uuid}. Expected 128 bit string (e.g. "0000180d-0000-1000-8000-00805f9b34fb").`);
		return uuid;
	}
	// node_modules/@capacitor-community/bluetooth-le/dist/esm/bleClient.js
	init_dist();
	var BleClientClass = class {
		constructor() {
			this.scanListener = null;
			this.eventListeners = /* @__PURE__ */ new Map();
			this.queue = getQueue(true);
		}
		enableQueue() {
			this.queue = getQueue(true);
		}
		disableQueue() {
			this.queue = getQueue(false);
		}
		async initialize(options) {
			await this.queue(async () => {
				await BluetoothLe.initialize(options);
			});
		}
		async isEnabled() {
			return await this.queue(async () => {
				return (await BluetoothLe.isEnabled()).value;
			});
		}
		async requestEnable() {
			await this.queue(async () => {
				await BluetoothLe.requestEnable();
			});
		}
		async enable() {
			await this.queue(async () => {
				await BluetoothLe.enable();
			});
		}
		async disable() {
			await this.queue(async () => {
				await BluetoothLe.disable();
			});
		}
		async startEnabledNotifications(callback) {
			await this.queue(async () => {
				var _a;
				const key = `onEnabledChanged`;
				await ((_a = this.eventListeners.get(key)) === null || _a === void 0 ? void 0 : _a.remove());
				const listener = await BluetoothLe.addListener(key, (result) => {
					callback(result.value);
				});
				this.eventListeners.set(key, listener);
				await BluetoothLe.startEnabledNotifications();
			});
		}
		async stopEnabledNotifications() {
			await this.queue(async () => {
				var _a;
				const key = `onEnabledChanged`;
				await ((_a = this.eventListeners.get(key)) === null || _a === void 0 ? void 0 : _a.remove());
				this.eventListeners.delete(key);
				await BluetoothLe.stopEnabledNotifications();
			});
		}
		async isLocationEnabled() {
			return await this.queue(async () => {
				return (await BluetoothLe.isLocationEnabled()).value;
			});
		}
		async openLocationSettings() {
			await this.queue(async () => {
				await BluetoothLe.openLocationSettings();
			});
		}
		async openBluetoothSettings() {
			await this.queue(async () => {
				await BluetoothLe.openBluetoothSettings();
			});
		}
		async openAppSettings() {
			await this.queue(async () => {
				await BluetoothLe.openAppSettings();
			});
		}
		async setDisplayStrings(displayStrings) {
			await this.queue(async () => {
				await BluetoothLe.setDisplayStrings(displayStrings);
			});
		}
		async requestDevice(options) {
			options = options ? this.validateRequestBleDeviceOptions(options) : void 0;
			return await this.queue(async () => {
				return await BluetoothLe.requestDevice(options);
			});
		}
		async requestLEScan(options, callback) {
			options = this.validateRequestBleDeviceOptions(options);
			await this.queue(async () => {
				var _a;
				await ((_a = this.scanListener) === null || _a === void 0 ? void 0 : _a.remove());
				this.scanListener = await BluetoothLe.addListener("onScanResult", (resultInternal) => {
					callback(Object.assign(Object.assign({}, resultInternal), {
						manufacturerData: this.convertObject(resultInternal.manufacturerData),
						serviceData: this.convertObject(resultInternal.serviceData),
						rawAdvertisement: resultInternal.rawAdvertisement ? this.convertValue(resultInternal.rawAdvertisement) : void 0
					}));
				});
				await BluetoothLe.requestLEScan(options);
			});
		}
		async stopLEScan() {
			await this.queue(async () => {
				var _a;
				await ((_a = this.scanListener) === null || _a === void 0 ? void 0 : _a.remove());
				this.scanListener = null;
				await BluetoothLe.stopLEScan();
			});
		}
		async getDevices(deviceIds) {
			if (!Array.isArray(deviceIds)) throw new Error("deviceIds must be an array");
			return this.queue(async () => {
				return (await BluetoothLe.getDevices({ deviceIds })).devices;
			});
		}
		async getConnectedDevices(services) {
			if (!Array.isArray(services)) throw new Error("services must be an array");
			services = services.map(parseUUID);
			return this.queue(async () => {
				return (await BluetoothLe.getConnectedDevices({ services })).devices;
			});
		}
		async getBondedDevices() {
			return this.queue(async () => {
				return (await BluetoothLe.getBondedDevices()).devices;
			});
		}
		async connect(deviceId, onDisconnect, options) {
			await this.queue(async () => {
				var _a;
				if (onDisconnect) {
					const key = `disconnected|${deviceId}`;
					await ((_a = this.eventListeners.get(key)) === null || _a === void 0 ? void 0 : _a.remove());
					const listener = await BluetoothLe.addListener(key, () => {
						onDisconnect(deviceId);
					});
					this.eventListeners.set(key, listener);
				}
				await BluetoothLe.connect(Object.assign({ deviceId }, options));
			});
		}
		async createBond(deviceId, options) {
			await this.queue(async () => {
				await BluetoothLe.createBond(Object.assign({ deviceId }, options));
			});
		}
		async isBonded(deviceId) {
			return await this.queue(async () => {
				return (await BluetoothLe.isBonded({ deviceId })).value;
			});
		}
		async disconnect(deviceId) {
			await this.queue(async () => {
				await BluetoothLe.disconnect({ deviceId });
			});
		}
		async getServices(deviceId) {
			return await this.queue(async () => {
				return (await BluetoothLe.getServices({ deviceId })).services;
			});
		}
		async discoverServices(deviceId) {
			await this.queue(async () => {
				await BluetoothLe.discoverServices({ deviceId });
			});
		}
		async getMtu(deviceId) {
			return await this.queue(async () => {
				return (await BluetoothLe.getMtu({ deviceId })).value;
			});
		}
		async requestConnectionPriority(deviceId, connectionPriority) {
			await this.queue(async () => {
				await BluetoothLe.requestConnectionPriority({
					deviceId,
					connectionPriority
				});
			});
		}
		async readRssi(deviceId) {
			return await this.queue(async () => {
				const result = await BluetoothLe.readRssi({ deviceId });
				return parseFloat(result.value);
			});
		}
		async read(deviceId, service, characteristic, options) {
			service = parseUUID(service);
			characteristic = parseUUID(characteristic);
			return await this.queue(async () => {
				const result = await BluetoothLe.read(Object.assign({
					deviceId,
					service,
					characteristic
				}, options));
				return this.convertValue(result.value);
			});
		}
		async write(deviceId, service, characteristic, value, options) {
			service = parseUUID(service);
			characteristic = parseUUID(characteristic);
			return this.queue(async () => {
				if (!(value === null || value === void 0 ? void 0 : value.buffer)) throw new Error("Invalid data.");
				let writeValue = value;
				if (Capacitor.getPlatform() !== "web") writeValue = dataViewToHexString(value);
				await BluetoothLe.write(Object.assign({
					deviceId,
					service,
					characteristic,
					value: writeValue
				}, options));
			});
		}
		async writeWithoutResponse(deviceId, service, characteristic, value, options) {
			service = parseUUID(service);
			characteristic = parseUUID(characteristic);
			await this.queue(async () => {
				if (!(value === null || value === void 0 ? void 0 : value.buffer)) throw new Error("Invalid data.");
				let writeValue = value;
				if (Capacitor.getPlatform() !== "web") writeValue = dataViewToHexString(value);
				await BluetoothLe.writeWithoutResponse(Object.assign({
					deviceId,
					service,
					characteristic,
					value: writeValue
				}, options));
			});
		}
		async readDescriptor(deviceId, service, characteristic, descriptor, options) {
			service = parseUUID(service);
			characteristic = parseUUID(characteristic);
			descriptor = parseUUID(descriptor);
			return await this.queue(async () => {
				const result = await BluetoothLe.readDescriptor(Object.assign({
					deviceId,
					service,
					characteristic,
					descriptor
				}, options));
				return this.convertValue(result.value);
			});
		}
		async writeDescriptor(deviceId, service, characteristic, descriptor, value, options) {
			service = parseUUID(service);
			characteristic = parseUUID(characteristic);
			descriptor = parseUUID(descriptor);
			return this.queue(async () => {
				if (!(value === null || value === void 0 ? void 0 : value.buffer)) throw new Error("Invalid data.");
				let writeValue = value;
				if (Capacitor.getPlatform() !== "web") writeValue = dataViewToHexString(value);
				await BluetoothLe.writeDescriptor(Object.assign({
					deviceId,
					service,
					characteristic,
					descriptor,
					value: writeValue
				}, options));
			});
		}
		async startNotifications(deviceId, service, characteristic, callback, options) {
			service = parseUUID(service);
			characteristic = parseUUID(characteristic);
			await this.queue(async () => {
				var _a;
				const key = `notification|${deviceId}|${service}|${characteristic}`;
				await ((_a = this.eventListeners.get(key)) === null || _a === void 0 ? void 0 : _a.remove());
				const listener = await BluetoothLe.addListener(key, (event) => {
					callback(this.convertValue(event === null || event === void 0 ? void 0 : event.value));
				});
				this.eventListeners.set(key, listener);
				await BluetoothLe.startNotifications(Object.assign({
					deviceId,
					service,
					characteristic
				}, options));
			});
		}
		async stopNotifications(deviceId, service, characteristic) {
			service = parseUUID(service);
			characteristic = parseUUID(characteristic);
			await this.queue(async () => {
				var _a;
				const key = `notification|${deviceId}|${service}|${characteristic}`;
				await ((_a = this.eventListeners.get(key)) === null || _a === void 0 ? void 0 : _a.remove());
				this.eventListeners.delete(key);
				await BluetoothLe.stopNotifications({
					deviceId,
					service,
					characteristic
				});
			});
		}
		validateRequestBleDeviceOptions(options) {
			options = Object.assign({}, options);
			if (options.services) options.services = options.services.map(parseUUID);
			if (options.optionalServices) options.optionalServices = options.optionalServices.map(parseUUID);
			if (options.serviceData && Capacitor.getPlatform() !== "web") options.serviceData = options.serviceData.map((filter) => Object.assign(Object.assign({}, filter), {
				serviceUuid: parseUUID(filter.serviceUuid),
				dataPrefix: toHexString(filter.dataPrefix),
				mask: toHexString(filter.mask)
			}));
			if (options.manufacturerData) {
				if (Capacitor.getPlatform() !== "web") options.manufacturerData = options.manufacturerData.map((filter) => Object.assign(Object.assign({}, filter), {
					dataPrefix: toHexString(filter.dataPrefix),
					mask: toHexString(filter.mask)
				}));
				else options.manufacturerData = options.manufacturerData.map((filter) => Object.assign(Object.assign({}, filter), {
					dataPrefix: toUint8Array(filter.dataPrefix),
					mask: toUint8Array(filter.mask)
				}));
			}
			return options;
		}
		convertValue(value) {
			if (typeof value === "string") return hexStringToDataView(value);
			else if (value === void 0) return /* @__PURE__ */ new DataView(/* @__PURE__ */ new ArrayBuffer(0));
			return value;
		}
		convertObject(obj) {
			if (obj === void 0) return;
			const result = {};
			for (const key of Object.keys(obj)) result[key] = this.convertValue(obj[key]);
			return result;
		}
	};
	var BleClient = new BleClientClass();
	// src/modules/ble-vitals.js
	var uuid = (short) => "0000" + short.toString(16).padStart(4, "0") + "-0000-1000-8000-00805f9b34fb";
	var SERVICES = {
		heartRate: uuid(6157),
		plx: uuid(6178),
		bloodPressure: uuid(6160),
		thermometer: uuid(6153)
	};
	var CHARS = {
		hrMeasurement: uuid(10807),
		plxContinuous: uuid(10847),
		plxSpot: uuid(10846),
		bpMeasurement: uuid(10805),
		temperature: uuid(10780)
	};
	/** IEEE-11073 16-bit SFLOAT (4-bit exponent, 12-bit mantissa). null for the special values (NaN, NRes, ±INF). */
	function sfloat(raw) {
		const v = raw & 65535;
		let mantissa = v & 4095;
		let exponent = v >> 12;
		if (mantissa === 2047 || mantissa === 2048 || mantissa === 2046 || mantissa === 2050 || mantissa === 2049) return null;
		if (mantissa >= 2048) mantissa = -(4096 - mantissa);
		if (exponent >= 8) exponent = -(16 - exponent);
		return round(mantissa * Math.pow(10, exponent));
	}
	/** IEEE-11073 32-bit FLOAT (8-bit exponent, 24-bit mantissa). */
	function float32(raw) {
		let mantissa = raw & 0xffffff;
		let exponent = raw >> 24 & 255;
		if (mantissa === 8388607 || mantissa === 8388608 || mantissa === 8388606 || mantissa === 8388610 || mantissa === 8388609) return null;
		if (mantissa >= 8388608) mantissa = -(16777216 - mantissa);
		if (exponent >= 128) exponent = -(256 - exponent);
		return round(mantissa * Math.pow(10, exponent));
	}
	function round(x) {
		return Math.round(x * 100) / 100;
	}
	/** Heart Rate Measurement (0x2A37): { heart_rate }. */
	function parseHeartRate(dv) {
		if (!dv || dv.byteLength < 2) return null;
		const hr = dv.getUint8(0) & 1 ? dv.byteLength >= 3 ? dv.getUint16(1, true) : null : dv.getUint8(1);
		return hr ? { heart_rate: hr } : null;
	}
	/** PLX Continuous (0x2A5F) or Spot-check (0x2A5E): { spo2, heart_rate }. Both start with flags, SpO2, PR as SFLOATs. */
	function parsePlx(dv) {
		if (!dv || dv.byteLength < 5) return null;
		const spo2 = sfloat(dv.getUint16(1, true));
		const pr = sfloat(dv.getUint16(3, true));
		const out = {};
		if (spo2 != null && spo2 > 0 && spo2 <= 100) out.spo2 = Math.round(spo2);
		if (pr != null && pr > 0 && pr < 300) out.heart_rate = Math.round(pr);
		return Object.keys(out).length ? out : null;
	}
	/** Blood Pressure Measurement (0x2A35): { systolic_bp, diastolic_bp, heart_rate? } in mmHg (kPa converted). */
	function parseBloodPressure(dv) {
		if (!dv || dv.byteLength < 7) return null;
		const flags = dv.getUint8(0);
		const kpa = !!(flags & 1);
		let sys = sfloat(dv.getUint16(1, true)), dia = sfloat(dv.getUint16(3, true));
		if (sys == null || dia == null) return null;
		if (kpa) {
			sys = sys * 7.50062;
			dia = dia * 7.50062;
		}
		let off = 7;
		if (flags & 2) off += 7;
		const out = {
			systolic_bp: Math.round(sys),
			diastolic_bp: Math.round(dia)
		};
		if (flags & 4 && dv.byteLength >= off + 2) {
			const pr = sfloat(dv.getUint16(off, true));
			if (pr != null && pr > 0 && pr < 300) out.heart_rate = Math.round(pr);
		}
		return out;
	}
	/** Temperature Measurement (0x2A1C): { temperature_c }. */
	function parseTemperature(dv) {
		if (!dv || dv.byteLength < 5) return null;
		const flags = dv.getUint8(0);
		let t = float32(dv.getUint32(1, true));
		if (t == null) return null;
		if (flags & 1) t = (t - 32) * 5 / 9;
		return { temperature_c: Math.round(t * 10) / 10 };
	}
	/** Readings that make clinical sense; anything else is dropped (a loose probe reads 0 or 255). */
	function plausible(r) {
		const out = {};
		if (r.heart_rate != null && r.heart_rate >= 20 && r.heart_rate <= 250) out.heart_rate = r.heart_rate;
		if (r.spo2 != null && r.spo2 >= 50 && r.spo2 <= 100) out.spo2 = r.spo2;
		if (r.systolic_bp != null && r.systolic_bp >= 40 && r.systolic_bp <= 300) out.systolic_bp = r.systolic_bp;
		if (r.diastolic_bp != null && r.diastolic_bp >= 20 && r.diastolic_bp <= 200 && (out.systolic_bp == null || r.diastolic_bp < out.systolic_bp)) out.diastolic_bp = r.diastolic_bp;
		if (r.temperature_c != null && r.temperature_c >= 25 && r.temperature_c <= 45) out.temperature_c = r.temperature_c;
		return out;
	}
	var SUBSCRIPTIONS = [
		{
			service: SERVICES.heartRate,
			characteristic: CHARS.hrMeasurement,
			parse: parseHeartRate,
			label: "heart rate"
		},
		{
			service: SERVICES.plx,
			characteristic: CHARS.plxContinuous,
			parse: parsePlx,
			label: "SpO₂"
		},
		{
			service: SERVICES.plx,
			characteristic: CHARS.plxSpot,
			parse: parsePlx,
			label: "SpO₂"
		},
		{
			service: SERVICES.bloodPressure,
			characteristic: CHARS.bpMeasurement,
			parse: parseBloodPressure,
			label: "blood pressure"
		},
		{
			service: SERVICES.thermometer,
			characteristic: CHARS.temperature,
			parse: parseTemperature,
			label: "temperature"
		}
	];
	/**
	* Pick a monitor and stream its readings.
	*   ble        the BleClient from @capacitor-community/bluetooth-le
	*   onReading  (reading, source) for each plausible reading
	*   onState    ({ state: 'connecting'|'connected'|'disconnected', name, reads: [labels] })
	* Resolves with { name, deviceId, reads, disconnect() }, or rejects with a
	* message the crew can act on.
	*/
	async function connectMonitor(ble, onReading, onState) {
		const say = (s) => {
			try {
				if (onState) onState(s);
			} catch (_) {}
		};
		try {
			await ble.initialize();
		} catch (e) {
			throw new Error(/permission/i.test(String(e && e.message)) ? "Allow Nearby devices (Bluetooth) for GoldenHour in Android settings." : "Bluetooth is not available on this phone.");
		}
		try {
			if (ble.isEnabled && !await ble.isEnabled()) throw new Error("off");
		} catch (_) {
			throw new Error("Turn Bluetooth on, then try again.");
		}
		let device;
		try {
			device = await ble.requestDevice({ optionalServices: Object.values(SERVICES) });
		} catch (e) {
			throw new Error(/cancel/i.test(String(e && e.message)) ? "No monitor chosen." : "Could not search for monitors.");
		}
		const name = device.name || "Monitor";
		say({
			state: "connecting",
			name
		});
		let dropped = false;
		await ble.connect(device.deviceId, () => {
			dropped = true;
			say({
				state: "disconnected",
				name
			});
		});
		const services = await ble.getServices(device.deviceId).catch(() => []);
		const has = (s, c) => services.some((x) => String(x.uuid).toLowerCase() === s && (x.characteristics || []).some((ch) => String(ch.uuid).toLowerCase() === c));
		const reads = [];
		for (const sub of SUBSCRIPTIONS) {
			if (!has(sub.service, sub.characteristic)) continue;
			try {
				await ble.startNotifications(device.deviceId, sub.service, sub.characteristic, (dv) => {
					const r = sub.parse(dv);
					if (!r) return;
					const ok = plausible(r);
					if (Object.keys(ok).length) onReading(ok, name);
				});
				if (reads.indexOf(sub.label) === -1) reads.push(sub.label);
			} catch (_) {}
		}
		if (!reads.length) {
			await ble.disconnect(device.deviceId).catch(() => {});
			throw new Error(name + " does not use a standard Bluetooth health profile, so GoldenHour cannot read it. Type the vitals in.");
		}
		say({
			state: "connected",
			name,
			reads
		});
		return {
			name,
			deviceId: device.deviceId,
			reads,
			get dropped() {
				return dropped;
			},
			async disconnect() {
				for (const sub of SUBSCRIPTIONS) await ble.stopNotifications(device.deviceId, sub.service, sub.characteristic).catch(() => {});
				await ble.disconnect(device.deviceId).catch(() => {});
			}
		};
	}
	// src/modules/rtc-call.js
	function createCall(opts) {
		var o = opts || {};
		var call = {
			id: null,
			state: "idle",
			pc: null,
			local: null,
			pending: [],
			startedAt: 0,
			timer: null,
			muted: false,
			facing: o.role === "crew" ? "environment" : "user",
			relay: null
		};
		function say(state, info) {
			call.state = state;
			try {
				if (o.onState) o.onState(state, info || {});
			} catch (_) {}
		}
		function newId() {
			return (Date.now().toString(36) + Math.random().toString(36).slice(2, 10)).slice(0, 24);
		}
		function constraints() {
			return {
				audio: {
					echoCancellation: true,
					noiseSuppression: true
				},
				video: {
					facingMode: call.facing,
					width: { ideal: 960 },
					height: { ideal: 540 },
					frameRate: {
						ideal: 24,
						max: 30
					}
				}
			};
		}
		function getMedia() {
			if (call.local) return Promise.resolve(call.local);
			return o.media(constraints()).catch(function() {
				return o.media({
					audio: true,
					video: false
				});
			}).catch(function() {
				return null;
			}).then(function(s) {
				call.local = s;
				if (s && o.onLocal) o.onLocal(s);
				return s;
			});
		}
		function makePeer() {
			return o.ice().catch(function() {
				return {
					iceServers: [],
					relay: false
				};
			}).then(function(cfg) {
				call.relay = !!cfg.relay;
				var pc = new o.Peer({
					iceServers: cfg.iceServers || [],
					iceCandidatePoolSize: 2
				});
				call.pc = pc;
				pc.onicecandidate = function(e) {
					if (e.candidate) o.send("ice", { candidate: e.candidate.toJSON ? e.candidate.toJSON() : e.candidate }, call.id);
				};
				pc.ontrack = function(e) {
					if (o.onRemote) o.onRemote(e.streams && e.streams[0] ? e.streams[0] : null);
				};
				pc.onconnectionstatechange = function() {
					var s = pc.connectionState;
					if (s === "connected" && call.state !== "connected") {
						call.startedAt = Date.now();
						clearTimeout(call.timer);
						say("connected", { relay: call.relay });
					}
					if (s === "failed") end("failed", true);
				};
				if (call.local) call.local.getTracks().forEach(function(t) {
					pc.addTrack(t, call.local);
				});
				else {
					pc.addTransceiver("audio", { direction: "recvonly" });
					pc.addTransceiver("video", { direction: "recvonly" });
				}
				return pc;
			});
		}
		function flushIce() {
			var list = call.pending;
			call.pending = [];
			list.forEach(function(c) {
				call.pc.addIceCandidate(c).catch(function() {});
			});
		}
		function cleanup() {
			clearTimeout(call.timer);
			if (call.pc) try {
				call.pc.close();
			} catch (_) {}
			if (call.local) call.local.getTracks().forEach(function(t) {
				try {
					t.stop();
				} catch (_) {}
			});
			call.pc = null;
			call.local = null;
			call.pending = [];
		}
		function seconds() {
			return call.startedAt ? Math.round((Date.now() - call.startedAt) / 1e3) : 0;
		}
		function end(reason, tell) {
			if (call.state === "idle" || call.state === "ended") return;
			var secs = seconds();
			if (tell && call.id) o.send("hangup", {
				reason,
				seconds: secs
			}, call.id);
			cleanup();
			say("ended", {
				reason,
				seconds: secs
			});
			call.id = null;
			call.startedAt = 0;
		}
		return {
			get state() {
				return call.state;
			},
			get id() {
				return call.id;
			},
			get muted() {
				return call.muted;
			},
			/** Ring the other side. */
			start: function() {
				if (call.state !== "idle" && call.state !== "ended") return Promise.resolve(false);
				call.id = newId();
				say("calling");
				return getMedia().then(function() {
					if (call.state !== "calling") return false;
					o.send("invite", { video: !!(call.local && call.local.getVideoTracks().length) }, call.id);
					call.timer = setTimeout(function() {
						if (call.state === "calling") end("no-answer", true);
					}, 45e3);
					return true;
				});
			},
			/** Answer a ringing call. */
			accept: function() {
				if (call.state !== "ringing") return Promise.resolve(false);
				say("connecting");
				return getMedia().then(makePeer).then(function() {
					o.send("accept", {}, call.id);
					return true;
				}).catch(function() {
					end("failed", true);
					return false;
				});
			},
			decline: function() {
				if (call.state === "ringing") {
					o.send("decline", {}, call.id);
					cleanup();
					say("ended", { reason: "declined-here" });
					call.id = null;
				}
			},
			hangup: function() {
				end("hangup", true);
			},
			toggleMute: function() {
				call.muted = !call.muted;
				if (call.local) call.local.getAudioTracks().forEach(function(t) {
					t.enabled = !call.muted;
				});
				return call.muted;
			},
			/** Front / back camera (phones). */
			switchCamera: function() {
				if (!call.local || !call.local.getVideoTracks().length) return Promise.resolve(false);
				call.facing = call.facing === "environment" ? "user" : "environment";
				return o.media({
					audio: false,
					video: constraints().video
				}).then(function(s) {
					var track = s.getVideoTracks()[0];
					var old = call.local.getVideoTracks()[0];
					var sender = call.pc && call.pc.getSenders().find(function(x) {
						return x.track && x.track.kind === "video";
					});
					return (sender ? sender.replaceTrack(track) : Promise.resolve()).then(function() {
						if (old) {
							call.local.removeTrack(old);
							try {
								old.stop();
							} catch (_) {}
						}
						call.local.addTrack(track);
						if (o.onLocal) o.onLocal(call.local);
						return true;
					});
				}).catch(function() {
					return false;
				});
			},
			/** Every call:signal for this case comes here. */
			handle: function(msg) {
				if (!msg || msg.from === o.role) return;
				var t = msg.type, d = msg.data || {};
				if (t === "invite") {
					if (call.state !== "idle" && call.state !== "ended") {
						o.send("busy", {}, msg.call_id);
						return;
					}
					call.id = msg.call_id;
					say("ringing", {
						from: msg.from,
						hospital: msg.hospital_name,
						ambulance: msg.ambulance,
						video: d.video
					});
					call.timer = setTimeout(function() {
						if (call.state === "ringing") {
							cleanup();
							say("ended", { reason: "missed" });
							call.id = null;
						}
					}, 45e3);
					return;
				}
				if (msg.call_id !== call.id) return;
				if (t === "taken") {
					if (call.state === "ringing") {
						cleanup();
						say("ended", { reason: "answered-elsewhere" });
						call.id = null;
					}
					return;
				}
				if (t === "accept" && call.state === "calling") {
					clearTimeout(call.timer);
					say("connecting");
					makePeer().then(function(pc) {
						return pc.createOffer();
					}).then(function(offer) {
						return call.pc.setLocalDescription(offer).then(function() {
							o.send("offer", {
								sdp: offer.sdp,
								type: offer.type
							}, call.id);
						});
					}).catch(function() {
						end("failed", true);
					});
					return;
				}
				if (t === "offer" && call.pc) {
					call.pc.setRemoteDescription({
						type: "offer",
						sdp: d.sdp
					}).then(function() {
						flushIce();
						return call.pc.createAnswer();
					}).then(function(answer) {
						return call.pc.setLocalDescription(answer).then(function() {
							o.send("answer", {
								sdp: answer.sdp,
								type: answer.type
							}, call.id);
						});
					}).catch(function() {
						end("failed", true);
					});
					return;
				}
				if (t === "answer" && call.pc) {
					call.pc.setRemoteDescription({
						type: "answer",
						sdp: d.sdp
					}).then(flushIce).catch(function() {
						end("failed", true);
					});
					return;
				}
				if (t === "ice" && d.candidate) {
					if (call.pc && call.pc.remoteDescription) call.pc.addIceCandidate(d.candidate).catch(function() {});
					else call.pending.push(d.candidate);
					return;
				}
				if (t === "decline" || t === "busy") {
					end(t === "busy" ? "busy" : "declined", false);
					return;
				}
				if (t === "hangup") end("remote-hangup", false);
			},
			seconds
		};
	}
	// ../shared/age-bands.js
	var AGE_BANDS = [
		{
			id: "baby",
			label: "Baby",
			hint: "0 – 3",
			value: 1,
			min: 0,
			max: 3
		},
		{
			id: "child",
			label: "Child",
			hint: "3 – 17",
			value: 8,
			min: 3,
			max: 18
		},
		{
			id: "adult",
			label: "Adult",
			hint: "18 – 60",
			value: 35,
			min: 18,
			max: 60
		},
		{
			id: "senior",
			label: "Senior citizen",
			hint: "60+",
			value: 75,
			min: 60,
			max: 131
		},
		{
			id: "unknown",
			label: "Unknown",
			hint: "Not known",
			value: null,
			min: null,
			max: null
		}
	];
	var UNKNOWN = AGE_BANDS[AGE_BANDS.length - 1];
	function ageBandById(id) {
		return AGE_BANDS.find((b) => b.id === id) || null;
	}
	/** The band a stored age falls in — the inverse of the mapping above. */
	function describeAgeBand(age) {
		if (age === null || age === void 0 || !["number", "string"].includes(typeof age) || String(age).trim() === "") return UNKNOWN;
		const n = Number(age);
		if (!Number.isFinite(n) || n < 0 || n > 130) return UNKNOWN;
		return AGE_BANDS.find((b) => b.min !== null && n >= b.min && n < b.max) || UNKNOWN;
	}
	function ageBandLabel(age) {
		return describeAgeBand(age).label;
	}
	function toNumberOrNull(value) {
		if (value === null || value === void 0) return null;
		if (typeof value === "string" && value.trim() === "") return null;
		const n = Number(value);
		return Number.isFinite(n) ? n : null;
	}
	function toTextOrNull(value) {
		if (value === null || value === void 0) return null;
		const s = String(value).trim();
		return s === "" ? null : s;
	}
	var VITALS = {
		systolicBp: {
			range: [40, 300],
			bands: [
				[90, "critical"],
				[100, "caution"],
				[140, "good"],
				[180, "caution"],
				[1e400, "critical"]
			]
		},
		diastolicBp: {
			range: [20, 200],
			bands: [
				[50, "critical"],
				[60, "caution"],
				[90, "good"],
				[120, "caution"],
				[1e400, "critical"]
			]
		},
		heartRate: {
			range: [20, 300],
			bands: [
				[50, "critical"],
				[60, "caution"],
				[101, "good"],
				[121, "caution"],
				[1e400, "critical"]
			]
		},
		respRate: {
			range: [4, 80],
			bands: [
				[9, "critical"],
				[12, "caution"],
				[21, "good"],
				[30, "caution"],
				[1e400, "critical"]
			]
		},
		spo2: {
			range: [50, 100],
			bands: [
				[90, "critical"],
				[95, "caution"],
				[1e400, "good"]
			]
		},
		glucose: {
			range: [10, 900],
			bands: [
				[60, "critical"],
				[70, "caution"],
				[141, "good"],
				[250, "caution"],
				[1e400, "critical"]
			]
		}
	};
	var VITAL_KEYS = Object.keys(VITALS);
	/** The band a reading falls in, or null for blank / non-numeric / impossible. */
	function getBandFor(key, value) {
		const spec = VITALS[key];
		if (!spec) return null;
		const n = toNumberOrNull(value);
		if (n === null) return null;
		if (n < spec.range[0] || n > spec.range[1]) return null;
		for (const [ceiling, band] of spec.bands) if (n < ceiling) return band;
		return null;
	}
	/** True only for a value that was actually entered and is outside the range. */
	function isOutOfRange(key, value) {
		const spec = VITALS[key];
		if (!spec) return false;
		const n = toNumberOrNull(value);
		if (n === null) return false;
		return n < spec.range[0] || n > spec.range[1];
	}
	function deriveNeeds(form) {
		const f = form || {};
		const v = f.vitals || {};
		const needs = {
			ventilator: false,
			blood: false,
			imaging: false,
			ot: false,
			cathlab: false
		};
		const spo2 = toNumberOrNull(v.spo2);
		const sbp = toNumberOrNull(v.systolic_bp);
		if (f.consciousness === "Unconscious") needs.ventilator = true;
		if (spo2 !== null && spo2 < 90) needs.ventilator = true;
		if (sbp !== null && sbp < 90) needs.blood = true;
		switch (f.category) {
			case "TRAUMA":
			case "OBSTETRIC":
				needs.blood = true;
				needs.imaging = true;
				needs.ot = true;
				break;
			case "STROKE":
			case "NEURO":
				needs.imaging = true;
				break;
			case "CARDIAC":
				needs.imaging = true;
				needs.cathlab = true;
		}
		return needs;
	}
	function buildPayload(form) {
		const f = form || {};
		const source = toTextOrNull(f.originSource);
		const isMeasured = source === "gps" || source === "last-known";
		const payload = {
			case_type_id: toNumberOrNull(f.caseTypeId),
			age: toNumberOrNull(f.age),
			gender: toTextOrNull(f.gender) || "U",
			blood_group: toTextOrNull(f.bloodGroup),
			vitals: {
				systolic_bp: toNumberOrNull(f.systolicBp),
				diastolic_bp: toNumberOrNull(f.diastolicBp),
				heart_rate: toNumberOrNull(f.heartRate),
				resp_rate: toNumberOrNull(f.respRate),
				spo2: toNumberOrNull(f.spo2),
				glucose: toNumberOrNull(f.glucose)
			},
			consciousness: toTextOrNull(f.consciousness),
			origin: {
				lat: toNumberOrNull(f.lat),
				lng: toNumberOrNull(f.lng),
				accuracy_m: isMeasured ? toNumberOrNull(f.accuracy) : null,
				source
			},
			broadcast_radius_km: toNumberOrNull(f.radiusKm) === null ? 15 : toNumberOrNull(f.radiusKm),
			images: Array.isArray(f.images) ? f.images.slice(0, 4) : [],
			eta_minutes: toNumberOrNull(f.eta),
			notes: toTextOrNull(f.notes),
			ambulance_id: toTextOrNull(f.ambulanceId)
		};
		if (f.category === "STROKE") payload.stroke_assessment = {
			face: !!f.face,
			arm: !!f.arm,
			speech: !!f.speech,
			onset_hours: toNumberOrNull(f.onsetHours)
		};
		return payload;
	}
	var DEMO_CASE_TYPES = [
		{
			id: 1,
			category: "TRAUMA",
			label: "Road accident — multiple injuries",
			quick: true,
			short: "Road accident"
		},
		{
			id: 2,
			category: "TRAUMA",
			label: "Head injury",
			quick: true,
			short: "Head injury"
		},
		{
			id: 3,
			category: "TRAUMA",
			label: "Fall from height"
		},
		{
			id: 4,
			category: "TRAUMA",
			label: "Stab / gunshot / penetrating wound"
		},
		{
			id: 5,
			category: "TRAUMA",
			label: "Major burns"
		},
		{
			id: 6,
			category: "TRAUMA",
			label: "Crush injury / amputation"
		},
		{
			id: 7,
			category: "TRAUMA",
			label: "Suspected spinal injury"
		},
		{
			id: 8,
			category: "CARDIAC",
			label: "Chest pain / suspected heart attack",
			quick: true,
			short: "Chest pain"
		},
		{
			id: 9,
			category: "CARDIAC",
			label: "Cardiac arrest — CPR in progress",
			quick: true,
			short: "Cardiac arrest"
		},
		{
			id: 10,
			category: "CARDIAC",
			label: "Irregular heartbeat / arrhythmia"
		},
		{
			id: 11,
			category: "CARDIAC",
			label: "Heart failure / fluid in lungs"
		},
		{
			id: 12,
			category: "STROKE",
			label: "Stroke / sudden weakness or slurred speech",
			quick: true,
			short: "Stroke"
		},
		{
			id: 13,
			category: "STROKE",
			label: "Suspected TIA"
		},
		{
			id: 14,
			category: "NEURO",
			label: "Seizure / fits"
		},
		{
			id: 15,
			category: "NEURO",
			label: "Unresponsive — cause unknown"
		},
		{
			id: 16,
			category: "RESP",
			label: "Severe breathlessness / asthma attack",
			quick: true,
			short: "Breathless"
		},
		{
			id: 17,
			category: "RESP",
			label: "COPD flare-up"
		},
		{
			id: 18,
			category: "RESP",
			label: "Choking / blocked airway"
		},
		{
			id: 19,
			category: "RESP",
			label: "Drowning"
		},
		{
			id: 20,
			category: "METABOLIC",
			label: "Low blood sugar"
		},
		{
			id: 21,
			category: "METABOLIC",
			label: "High blood sugar / DKA"
		},
		{
			id: 22,
			category: "METABOLIC",
			label: "Heat stroke"
		},
		{
			id: 23,
			category: "OBSTETRIC",
			label: "Labour / delivery imminent"
		},
		{
			id: 24,
			category: "OBSTETRIC",
			label: "Pregnancy emergency"
		},
		{
			id: 25,
			category: "OBSTETRIC",
			label: "Newborn in distress"
		},
		{
			id: 26,
			category: "PAEDIATRIC",
			label: "Sick child"
		},
		{
			id: 27,
			category: "PAEDIATRIC",
			label: "Injured child"
		},
		{
			id: 28,
			category: "POISONING",
			label: "Poisoning / overdose"
		},
		{
			id: 29,
			category: "POISONING",
			label: "Snake bite / animal bite"
		},
		{
			id: 30,
			category: "ALLERGY",
			label: "Severe allergic reaction (anaphylaxis)"
		},
		{
			id: 31,
			category: "OTHER",
			label: "Heavy bleeding (not from injury)"
		},
		{
			id: 32,
			category: "OTHER",
			label: "Psychiatric emergency"
		},
		{
			id: 33,
			category: "OTHER",
			label: "Other emergency"
		}
	];
	var CATEGORY_LABELS = [
		["TRAUMA", "Trauma & injury"],
		["CARDIAC", "Cardiac"],
		["STROKE", "Stroke"],
		["NEURO", "Neurological"],
		["RESP", "Breathing & airway"],
		["METABOLIC", "Sugar, heat & metabolic"],
		["OBSTETRIC", "Pregnancy & birth"],
		["PAEDIATRIC", "Children"],
		["POISONING", "Poisoning & bites"],
		["ALLERGY", "Allergy"],
		["OTHER", "Other emergencies"]
	];
	function categoryOf(caseTypes, id) {
		const n = toNumberOrNull(id);
		if (n === null) return null;
		const t = (caseTypes || []).find((c) => Number(c.id) === n);
		return t ? t.category : null;
	}
	// src/modules/env.js
	var PLACEHOLDER = /replace[-_ ]?with|your[-_ ]?backend|example\.com|changeme/i;
	var DEFAULT_CONFIG = {
		SERVER_BASE: "",
		API_PATH: "/api/v1",
		MODE: "auto",
		REALTIME: true,
		POLL_MS: 4e3,
		FALLBACK_ORIGIN: {
			lat: 12.9716,
			lng: 77.5946,
			label: "Bengaluru city centre"
		}
	};
	/** A SERVER_BASE that is blank, whitespace or a leftover placeholder is unset. */
	function usableServerBase(value) {
		if (value === null || value === void 0) return null;
		const s = String(value).trim().replace(/\/+$/, "");
		if (!s) return null;
		if (PLACEHOLDER.test(s)) return null;
		if (!/^https?:\/\//i.test(s)) return null;
		return s;
	}
	function isCapacitorRuntime(win) {
		try {
			const cap = win && win.Capacitor;
			if (!cap) return false;
			if (typeof cap.isNativePlatform === "function") return !!cap.isNativePlatform();
			return !!cap.isNative;
		} catch (_) {
			return false;
		}
	}
	/**
	* Decide live-vs-demo and the API root, from the config file, the page URL
	* and the runtime. Pure: everything it needs is passed in.
	*/
	function resolveEnvironment(options) {
		const opts = options || {};
		const cfg = Object.assign({}, DEFAULT_CONFIG, opts.config || {});
		const loc = opts.location || {};
		const protocol = String(loc.protocol || "").toLowerCase();
		const origin = loc.origin && loc.origin !== "null" ? String(loc.origin).replace(/\/+$/, "") : null;
		const apiPath = cfg.API_PATH || "/api/v1";
		const capacitor = !!opts.capacitor;
		const base = !capacitor && !!origin && /^https?:$/.test(protocol) && /^\/ambulance(\/|$)/.test(String(loc.pathname || "")) ? null : usableServerBase(cfg.SERVER_BASE);
		let demo;
		let reason;
		if (typeof opts.forceDemo === "boolean") {
			demo = opts.forceDemo;
			reason = "forced by test harness";
		} else if (cfg.MODE === "demo") {
			demo = true;
			reason = "config MODE is demo";
		} else if (cfg.MODE === "live") {
			demo = false;
			reason = "config MODE is live";
		} else if (base) {
			demo = false;
			reason = "SERVER_BASE is configured";
		} else if (capacitor) {
			demo = true;
			reason = "running as an APK with no SERVER_BASE set";
		} else if (protocol === "file:") {
			demo = true;
			reason = "opened straight off disk — there is no server to talk to";
		} else if (protocol === "http:" || protocol === "https:") {
			demo = false;
			reason = "served over the network — using the page origin";
		} else {
			demo = true;
			reason = "no reachable backend could be determined";
		}
		const root = base || (demo ? null : origin);
		return {
			demo,
			reason,
			serverBase: base,
			serverRoot: root || null,
			apiRoot: root ? root + apiPath : null,
			realtime: cfg.REALTIME !== false,
			pollMs: Number(cfg.POLL_MS) > 0 ? Number(cfg.POLL_MS) : 4e3,
			fallbackOrigin: cfg.FALLBACK_ORIGIN || null,
			config: cfg
		};
	}
	// src/modules/geo.js
	var LAST_FIX_KEY = "gh_last_fix";
	var SOURCE_LABELS = {
		"gps": "GPS",
		"last-known": "recalled fix",
		"manual": "set by hand",
		"demo": "demo position"
	};
	function validCoords(lat, lng) {
		const a = toNumberOrNull(lat);
		const b = toNumberOrNull(lng);
		if (a === null || b === null) return null;
		if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
		if (a < -90 || a > 90) return null;
		if (b < -180 || b > 180) return null;
		if (a === 0 && b === 0) return null;
		return {
			lat: a,
			lng: b
		};
	}
	/**
	* Turn a GeolocationPositionError into something that tells the crew what to
	* do next, not just what broke. The secure-origin case gets its own wording
	* because "permission denied" is actively misleading there — nobody denied
	* anything, the browser refused to ask.
	*/
	function describeGeoError(err) {
		const code = err && err.code;
		const raw = String(err && err.message || "");
		if (/secure origin|secure context|only secure/i.test(raw)) return "This page is on plain http, so the browser will not release GPS. Use the app build, or pick a starting point below.";
		if (code === 1) return "Location permission was refused. Pick a starting point below, or allow location and try again.";
		if (code === 2) return "The device could not get a fix. Pick a starting point below, or type the coordinates.";
		if (code === 3) return "Locating timed out. Pick a starting point below, or type the coordinates.";
		return "Location is unavailable. Pick a starting point below, or type the coordinates.";
	}
	function noGeolocationMessage() {
		return "This device offers no location service. Pick a starting point below, or type the coordinates.";
	}
	/** "4 min ago" / "just now" — the age is what makes a recalled fix judgeable. */
	function describeAge(ms) {
		if (!Number.isFinite(ms) || ms < 0) return "";
		const mins = Math.floor(ms / 6e4);
		if (mins < 1) return "just now";
		if (mins === 1) return "1 min ago";
		if (mins < 60) return mins + " min ago";
		const hours = Math.floor(mins / 60);
		return hours === 1 ? "1 hour ago" : hours + " hours ago";
	}
	function readLastFix(storage, now) {
		try {
			const raw = storage.getItem(LAST_FIX_KEY);
			if (!raw) return null;
			const fix = JSON.parse(raw);
			const coords = validCoords(fix && fix.lat, fix && fix.lng);
			if (!coords) return null;
			const ts = Number(fix.ts);
			if (!Number.isFinite(ts)) return null;
			const age = (now || Date.now()) - ts;
			if (age < 0 || age > 12e5) return null;
			return {
				lat: coords.lat,
				lng: coords.lng,
				accuracy: toNumberOrNull(fix.accuracy),
				ts,
				age
			};
		} catch (_) {
			return null;
		}
	}
	function writeLastFix(storage, fix) {
		try {
			storage.setItem(LAST_FIX_KEY, JSON.stringify({
				lat: fix.lat,
				lng: fix.lng,
				accuracy: fix.accuracy == null ? null : fix.accuracy,
				ts: Date.now()
			}));
			return true;
		} catch (_) {
			return false;
		}
	}
	// src/modules/transport.js
	var DEMO_HOSPITALS_NOTIFIED = 3;
	var DEMO_ACCEPTOR = {
		hospital_id: 1,
		name: "Demo City ER",
		distance_km: 3.4,
		phone: "+911234567890",
		lat: 12.9899,
		lng: 77.5921
	};
	var NetworkError = class extends Error {
		constructor(message) {
			super(message || "Network unreachable");
			this.name = "NetworkError";
			this.network = true;
		}
	};
	var RejectedError = class extends Error {
		constructor(message, status) {
			super(message || "Rejected");
			this.name = "RejectedError";
			this.status = status;
		}
	};
	function createLiveTransport(apiRoot, fetchImpl) {
		const doFetch = fetchImpl;
		const url = (path) => apiRoot.replace(/\/+$/, "") + path;
		async function readJson(res) {
			try {
				return await res.json();
			} catch (_) {
				return null;
			}
		}
		return {
			kind: "live",
			async caseTypes() {
				const res = await doFetch(url("/case-types"));
				if (!res.ok) throw new RejectedError("HTTP " + res.status, res.status);
				return await res.json();
			},
			async broadcast(payload, clientRequestId) {
				let res;
				try {
					res = await doFetch(url("/requests"), {
						method: "POST",
						headers: {
							"Content-Type": "application/json",
							"X-Client-Request-Id": clientRequestId
						},
						body: JSON.stringify(payload)
					});
				} catch (err) {
					throw new NetworkError(err && err.message);
				}
				if (res.status >= 500) throw new NetworkError("Server error " + res.status);
				const body = await readJson(res);
				if (!res.ok) throw new RejectedError(body && body.message || "HTTP " + res.status, res.status);
				return body;
			},
			async status(caseCode, crewToken) {
				let res;
				try {
					res = await doFetch(url("/requests/" + encodeURIComponent(caseCode)), { headers: { "X-Crew-Token": crewToken || "" } });
				} catch (err) {
					throw new NetworkError(err && err.message);
				}
				if (!res.ok) throw new RejectedError("HTTP " + res.status, res.status);
				return await res.json();
			}
		};
	}
	function createDemoTransport(options) {
		const opts = options || {};
		const delay = () => Number(opts.postMs && opts.postMs()) || 300;
		const shouldFail = () => !!(opts.shouldFail && opts.shouldFail());
		const wait = (ms) => new Promise((r) => setTimeout(r, ms));
		let counter = 0;
		const cases = /* @__PURE__ */ new Map();
		return {
			kind: "demo",
			async caseTypes() {
				return opts.caseTypes || [];
			},
			async broadcast(payload) {
				await wait(delay());
				if (shouldFail()) throw new NetworkError("Demo mode: simulated send failure");
				counter += 1;
				const id = "GH-DEMO-" + String(counter).padStart(4, "0");
				const now = Date.now();
				cases.set(id, {
					id,
					created: now,
					payload
				});
				return {
					id,
					crew_token: "demo-" + id,
					status: "PENDING",
					hospitals_notified: DEMO_HOSPITALS_NOTIFIED,
					expires_at: new Date(now + 18e4).toISOString(),
					priority: "RED"
				};
			},
			async status(caseCode) {
				const entry = cases.get(caseCode);
				if (!entry) throw new RejectedError("Unknown case", 404);
				if (!(Date.now() - entry.created >= Math.max(20, delay() * 4))) return {
					id: caseCode,
					status: "PENDING",
					hospitals_notified: DEMO_HOSPITALS_NOTIFIED,
					priority: "RED"
				};
				return {
					id: caseCode,
					status: "ACCEPTED",
					priority: "RED",
					hospitals_notified: DEMO_HOSPITALS_NOTIFIED,
					accepted_by: DEMO_ACCEPTOR.name,
					accepted_hospital: Object.assign({}, DEMO_ACCEPTOR)
				};
			}
		};
	}
	// src/modules/outbox.js
	var OUTBOX_KEY = "goldenhour.outbox";
	var STALE_MS = 9e5;
	function createOutbox(storage, options) {
		const opts = options || {};
		let entries = read();
		function read() {
			try {
				const raw = storage.getItem(OUTBOX_KEY);
				const parsed = raw ? JSON.parse(raw) : [];
				return Array.isArray(parsed) ? parsed.slice(0, 3) : [];
			} catch (_) {
				return [];
			}
		}
		function persist() {
			try {
				storage.setItem(OUTBOX_KEY, JSON.stringify(entries.slice(0, 3)));
				return true;
			} catch (err) {
				const stripped = entries.slice().reverse().find((e) => e.payload && e.payload.images && e.payload.images.length);
				if (stripped) {
					stripped.payload.images = [];
					stripped.photos_dropped = true;
					try {
						storage.setItem(OUTBOX_KEY, JSON.stringify(entries.slice(0, 3)));
						return true;
					} catch (_) {}
				}
				return false;
			}
		}
		return {
			all() {
				return entries.slice();
			},
			count() {
				return entries.length;
			},
			isEmpty() {
				return entries.length === 0;
			},
			/** @returns true if the case is safely queued, false if it could not be. */
			enqueue(payload) {
				const entry = {
					id: "ob-" + Date.now() + "-" + Math.floor(Math.random() * 1e6).toString(36),
					payload,
					created_at: (/* @__PURE__ */ new Date()).toISOString(),
					attempts: 0,
					last_error: null,
					last_attempt_at: null
				};
				entries.unshift(entry);
				entries = entries.slice(0, 3);
				return persist() ? entry : (entries = entries.filter((e) => e !== entry), false);
			},
			remove(id) {
				entries = entries.filter((e) => e.id !== id);
				persist();
			},
			clear() {
				entries = [];
				persist();
			},
			stale(now) {
				const cutoff = (now || Date.now()) - STALE_MS;
				return entries.filter((e) => new Date(e.created_at).getTime() <= cutoff);
			},
			/**
			* Try to send everything that is not stale. `send` is the transport's
			* broadcast(payload, clientRequestId) — reusing the entry id as the
			* idempotency key is what stops a double flush creating two cases.
			*/
			async flush(send, now) {
				if (!entries.length) return {
					sent: [],
					kept: entries.length,
					stale: this.stale(now).length
				};
				const cutoff = (now || Date.now()) - STALE_MS;
				const sent = [];
				const keep = [];
				for (const entry of entries) {
					if (new Date(entry.created_at).getTime() <= cutoff) {
						keep.push(entry);
						continue;
					}
					try {
						const res = await send(entry.payload, entry.id);
						sent.push({
							entry,
							response: res
						});
					} catch (err) {
						entry.attempts += 1;
						entry.last_attempt_at = (/* @__PURE__ */ new Date()).toISOString();
						entry.last_error = err && err.message || "unknown";
						if (err && err.status >= 400 && err.status < 500 && err.status !== 429) {
							if (opts.onRejected) opts.onRejected(entry, err);
						} else keep.push(entry);
					}
				}
				entries = keep;
				persist();
				return {
					sent,
					kept: entries.length,
					stale: this.stale(now).length
				};
			}
		};
	}
	// src/modules/cases.js
	var CASES_KEY = "goldenhour.cases";
	var OPEN_STATUSES = ["PENDING", "ACCEPTED"];
	var RECENT_ARRIVAL_MS = 3e5;
	var FALLBACK_TRIP_MS = 108e5;
	function createCaseBook(storage) {
		let items = read();
		function read() {
			try {
				const raw = storage.getItem(CASES_KEY);
				const parsed = raw ? JSON.parse(raw) : [];
				return Array.isArray(parsed) ? parsed.slice(0, 12) : [];
			} catch (_) {
				return [];
			}
		}
		function persist() {
			try {
				storage.setItem(CASES_KEY, JSON.stringify(items.slice(0, 12)));
			} catch (_) {}
		}
		return {
			all() {
				return items.slice();
			},
			/** The one case the crew is currently running, if any. */
			active() {
				return items.find((c) => OPEN_STATUSES.indexOf(c.status) !== -1) || null;
			},
			/**
			* What the Home screen should show.
			*
			* An open case, or — when there is none — a case that arrived in the last
			* few minutes. Without the second half, tapping "Reached hospital" made
			* the entire card vanish along with the confirmation that the arrival had
			* been recorded at all, which is the one moment the crew most needs to
			* see it. It clears itself; nothing has to be dismissed.
			*/
			current(now) {
				const open = this.active();
				if (open) return open;
				const heading = items.find((c) => c.fallback_active && (now || Date.now()) - new Date(c.updated_at || c.created_at).getTime() < FALLBACK_TRIP_MS);
				if (heading) return heading;
				const cutoff = (now || Date.now()) - RECENT_ARRIVAL_MS;
				return items.find((c) => c.status === "ARRIVED" && new Date(c.updated_at || c.created_at).getTime() > cutoff) || null;
			},
			get(caseCode) {
				return items.find((c) => c.case_code === caseCode) || null;
			},
			/** v9.8: drop one entry (a queued case once it is sent or discarded). */
			remove(caseCode) {
				const n = items.length;
				items = items.filter((c) => c.case_code !== caseCode);
				if (items.length !== n) persist();
			},
			record(entry) {
				const existing = items.find((c) => c.case_code === entry.case_code);
				if (existing) Object.assign(existing, entry, { updated_at: (/* @__PURE__ */ new Date()).toISOString() });
				else {
					items.unshift(Object.assign({
						created_at: (/* @__PURE__ */ new Date()).toISOString(),
						updated_at: (/* @__PURE__ */ new Date()).toISOString(),
						status: "PENDING"
					}, entry));
					items = items.slice(0, 12);
				}
				persist();
				return this.get(entry.case_code);
			},
			setStatus(caseCode, status, extra) {
				const c = this.get(caseCode);
				if (!c) return null;
				c.status = status;
				c.updated_at = (/* @__PURE__ */ new Date()).toISOString();
				if (extra) Object.assign(c, extra);
				persist();
				return c;
			},
			clear() {
				items = [];
				persist();
			}
		};
	}
	var STATUS_TEXT = {
		PENDING: "Waiting for a hospital",
		ACCEPTED: "Accepted — en route",
		ARRIVED: "Arrived",
		EXPIRED: "No hospital accepted",
		REJECTED: "Declined by all",
		CANCELLED: "Cancelled",
		QUEUED: "Queued — no signal"
	};
	var STATUS_TONE = {
		PENDING: "caution",
		ACCEPTED: "good",
		ARRIVED: "good",
		EXPIRED: "critical",
		REJECTED: "critical",
		CANCELLED: "muted",
		QUEUED: "caution"
	};
	function describeWhen(iso, now) {
		const t = new Date(iso).getTime();
		if (!Number.isFinite(t)) return "";
		const mins = Math.floor(((now || Date.now()) - t) / 6e4);
		if (mins < 1) return "just now";
		if (mins === 1) return "1 min ago";
		if (mins < 60) return mins + " min ago";
		const hours = Math.floor(mins / 60);
		if (hours < 24) return hours === 1 ? "1 hour ago" : hours + " hours ago";
		const days = Math.floor(hours / 24);
		return days === 1 ? "yesterday" : days + " days ago";
	}
	// src/main.js
	(typeof window !== "undefined" ? window : globalThis).GH = {
		MAX_IMAGES: 4,
		VITAL_KEYS,
		DEMO_CASE_TYPES,
		CATEGORY_LABELS,
		AGE_BANDS,
		ageBandById,
		describeAgeBand,
		ageBandLabel,
		getBandFor,
		isOutOfRange,
		toNumberOrNull,
		toTextOrNull,
		buildPayload,
		deriveNeeds,
		categoryOf
	};
	if (typeof window !== "undefined" && typeof document !== "undefined") {
		if (document.getElementById("app")) start();
		else document.addEventListener("DOMContentLoaded", start);
	}
	function start() {
		try {
			boot(window, document);
		} catch (err) {
			try {
				const banner = document.getElementById("loadError");
				const text = document.getElementById("loadErrorText");
				if (text) text.textContent = "The app failed to start: " + (err && err.message || err);
				if (banner) banner.hidden = false;
			} catch (_) {}
			if (window.console && console.error) console.error("[GoldenHour] boot failed", err);
		}
	}
	function boot(win, doc) {
		const $ = (id) => doc.getElementById(id);
		const $$ = (sel) => Array.prototype.slice.call(doc.querySelectorAll(sel));
		const on = (el, evt, fn) => {
			if (el) el.addEventListener(evt, fn);
		};
		const storage = safeStorage(win);
		let auth = null;
		const env = resolveEnvironment({
			config: win.GH_CONFIG,
			location: win.location,
			capacitor: isCapacitorRuntime(win),
			forceDemo: typeof win.__GH_DEMO === "boolean" ? win.__GH_DEMO : void 0
		});
		const pollMs = () => Number(win.__GH_POLL_MS) > 0 ? Number(win.__GH_POLL_MS) : env.pollMs;
		const transport = env.demo ? createDemoTransport({
			caseTypes: DEMO_CASE_TYPES,
			postMs: () => Number(win.__GH_DEMO_POST_MS) || 300,
			shouldFail: () => !!win.__GH_DEMO_FAIL
		}) : createLiveTransport(env.apiRoot || "", (url, opts) => {
			if (typeof win.fetch !== "function") return Promise.reject(new NetworkError("No fetch in this runtime"));
			const o = Object.assign({}, opts || {});
			if (auth && auth.token) o.headers = Object.assign({}, o.headers || {}, { Authorization: "Bearer " + auth.token });
			return win.fetch(url, o).then((res) => {
				if (res.status >= 502 && res.status <= 504) wakeServer();
				if ((res.status === 401 || res.status === 403) && res.clone) res.clone().json().then((b) => {
					if (b && isSignedOut(b)) ambulanceSignedOut(b.message);
				}).catch(() => {});
				return res;
			}, (err) => {
				wakeServer();
				throw err;
			});
		});
		let lastWake = 0;
		function wakeServer() {
			if (!env.serverRoot || typeof win.fetch !== "function" || Date.now() - lastWake < 6e4) return;
			lastWake = Date.now();
			win.fetch(env.serverRoot + "/wake", {
				mode: "no-cors",
				cache: "no-store"
			}).catch(() => {});
		}
		const outbox = createOutbox(storage, { onRejected: (entry) => toast("A queued case was refused by the server and discarded") });
		const caseBook = createCaseBook(storage);
		const state = {
			demo: env.demo,
			caseTypes: DEMO_CASE_TYPES.slice(),
			selected: {
				caseTypeId: null,
				category: null,
				gender: "U",
				ageBand: "unknown",
				bloodGroup: null,
				consciousness: null,
				radiusKm: 15
			},
			touched: {
				age: false,
				gender: false
			},
			fastState: {
				face: false,
				arm: false,
				speech: false
			},
			needs: {
				ventilator: false,
				blood: false,
				imaging: false,
				ot: false,
				cathlab: false
			},
			needsTouched: false,
			location: {
				lat: null,
				lng: null,
				accuracy: null,
				source: null,
				status: "locating"
			},
			images: [],
			activeCaseCode: null,
			lastResponse: null,
			lastPayload: null,
			lastClientRequestId: null,
			crewTokens: {},
			lastShare: null,
			fastEd: {
				armGrade: 1,
				speechGrade: 1,
				eye: 0,
				neglect: 0
			},
			cardiac: {
				stemi: "unknown",
				rosc: false,
				chestPain: false
			},
			trauma: { criteria: [] },
			autoCrit: {},
			handover: {
				ago: null,
				treatment: []
			},
			imageTags: [],
			extras: null,
			chatSeen: 0,
			arrivingShown: {},
			deteriorationSeen: null,
			view: null
		};
		let pollTimer = null;
		let flushTimer = null;
		let socket = null;
		let geoWatch = null;
		const VIEWS = {
			home: "homeView",
			new: "formScroll",
			cases: "casesView",
			settings: "settingsView",
			signin: "signinView",
			trip: "tripView"
		};
		const VIEW_IDS = [
			"homeView",
			"formScroll",
			"casesView",
			"settingsView",
			"signinView",
			"tripView"
		];
		function showView(name) {
			if (!state.demo && !auth) name = "signin";
			if (name !== "signin" && tripMode()) name = "trip";
			else if (name === "trip") name = "home";
			state.view = name;
			const tabs = $("tabbar");
			if (tabs) tabs.hidden = name === "signin" || name === "trip";
			doc.body.classList.toggle("on-trip", name === "trip");
			const target = VIEWS[name] || VIEWS.home;
			VIEW_IDS.forEach((id) => {
				const el = $(id);
				if (el) el.hidden = id !== target;
			});
			$$("#tabbar .tab").forEach((t) => {
				const isOn = t.dataset.view === name;
				t.classList.toggle("is-on", isOn);
				if (isOn) t.setAttribute("aria-current", "page");
				else t.removeAttribute("aria-current");
			});
			if (name === "home") renderHome();
			if (name === "cases") renderCaseList();
			if (name === "settings") renderSettings();
			if (name === "new") loadIncidents();
			if (typeof paintTicker === "function") try {
				paintTicker();
			} catch (_) {}
			if (name === "home" && typeof renderToday === "function") try {
				renderToday();
			} catch (_) {}
			if (name === "trip") {
				paintTrip();
				setTimeout(() => {
					if (nav.map) try {
						nav.map.invalidateSize();
					} catch (_) {}
				}, 60);
			}
			const el = $(target);
			if (el && typeof el.scrollTo === "function") el.scrollTo({ top: 0 });
			else if (el) el.scrollTop = 0;
		}
		on($("tabbar"), "click", (e) => {
			const t = e.target.closest(".tab");
			if (t) showView(t.dataset.view);
		});
		on($("startAlertBtn"), "click", () => showView("new"));
		$$(".quick-row").forEach((row) => on(row, "click", () => {
			const go = row.dataset.go;
			if (go === "active") {
				showView("home");
				const box = $("activeCaseBox");
				if (box && !box.hidden && box.scrollIntoView) box.scrollIntoView({ block: "start" });
			} else showView(go === "new" ? "new" : "cases");
		}));
		on($("continueCaseBtn"), "click", () => {
			if (state.lastResponse) $("successOverlay").hidden = false;
			else showView("new");
		});
		function renderCaseTypes() {
			const sel = $("caseType");
			const quick = $("quickCase");
			if (!sel) return;
			const keep = sel.value;
			sel.textContent = "";
			const placeholder = doc.createElement("option");
			placeholder.value = "";
			placeholder.textContent = "Select a case type…";
			sel.appendChild(placeholder);
			CATEGORY_LABELS.forEach(([key, label]) => {
				const inGroup = state.caseTypes.filter((t) => t.category === key);
				if (!inGroup.length) return;
				const group = doc.createElement("optgroup");
				group.label = label;
				inGroup.forEach((t) => {
					const opt = doc.createElement("option");
					opt.value = String(t.id);
					opt.textContent = t.label;
					group.appendChild(opt);
				});
				sel.appendChild(group);
			});
			const known = CATEGORY_LABELS.map((c) => c[0]);
			const others = state.caseTypes.filter((t) => known.indexOf(t.category) === -1);
			if (others.length) {
				const group = doc.createElement("optgroup");
				group.label = "Other";
				others.forEach((t) => {
					const opt = doc.createElement("option");
					opt.value = String(t.id);
					opt.textContent = t.label;
					group.appendChild(opt);
				});
				sel.appendChild(group);
			}
			sel.value = keep;
			if (quick) {
				quick.textContent = "";
				state.caseTypes.filter((t) => t.quick).forEach((t) => {
					const b = doc.createElement("button");
					b.type = "button";
					b.className = "chip chip-xs";
					b.setAttribute("data-case-id", String(t.id));
					b.textContent = t.short || t.label;
					quick.appendChild(b);
				});
			}
		}
		function selectCaseType(id) {
			const n = toNumberOrNull(id);
			state.selected.caseTypeId = n;
			state.selected.category = categoryOf(state.caseTypes, n);
			const sel = $("caseType");
			if (sel) sel.value = n === null ? "" : String(n);
			$$("#quickCase .chip").forEach((c) => c.classList.toggle("is-on", toNumberOrNull(c.dataset.caseId) === n));
			const stroke = $("strokeSection");
			if (stroke) stroke.hidden = state.selected.category !== "STROKE";
			const cardiac = $("cardiacSection");
			if (cardiac) cardiac.hidden = state.selected.category !== "CARDIAC";
			const trauma = $("traumaSection");
			if (trauma) trauma.hidden = state.selected.category !== "TRAUMA";
			paintScreens();
			refreshNeeds();
			refreshSubmitHint();
		}
		on($("caseType"), "change", (e) => selectCaseType(e.target.value));
		on($("quickCase"), "click", (e) => {
			const chip = e.target.closest(".chip");
			if (chip) selectCaseType(chip.dataset.caseId);
		});
		async function loadCaseTypes() {
			try {
				const list = await transport.caseTypes();
				if (Array.isArray(list) && list.length) {
					state.caseTypes = list;
					renderCaseTypes();
					selectCaseType(state.selected.caseTypeId);
				}
				setLoadError(null);
			} catch (err) {
				setLoadError("Using the built-in case list — the server list could not be loaded.");
			}
		}
		function setLoadError(message) {
			const banner = $("loadError");
			const text = $("loadErrorText");
			if (!banner) return;
			if (!message) {
				banner.hidden = true;
				return;
			}
			if (text) text.textContent = message;
			banner.hidden = false;
		}
		on($("retryListsBtn"), "click", () => {
			setLoadError(null);
			loadCaseTypes();
		});
		function bindRadioGroup(containerId, attr, onPick) {
			const container = $(containerId);
			on(container, "click", (e) => {
				const b = e.target.closest("[" + attr + "]");
				if (!b || !container.contains(b)) return;
				container.querySelectorAll("[" + attr + "]").forEach((x) => {
					const isOn = x === b;
					x.classList.toggle("is-on", isOn);
					if (x.hasAttribute("role")) x.setAttribute("aria-checked", isOn ? "true" : "false");
				});
				onPick(b.getAttribute(attr), b);
			});
		}
		bindRadioGroup("genderSeg", "data-value", (v) => {
			state.selected.gender = v;
			state.touched.gender = true;
			markAnswered();
		});
		bindRadioGroup("consciousnessGroup", "data-value", (v) => {
			state.selected.consciousness = v;
			refreshNeeds();
		});
		[
			"fastFace",
			"fastArm",
			"fastSpeech"
		].forEach((id) => {
			bindRadioGroup(id, "data-yn", (v) => {
				state.fastState[id.replace("fast", "").toLowerCase()] = v === "yes";
				paintScreens();
			});
		});
		bindRadioGroup("armGrade", "data-grade", (v) => {
			state.fastEd.armGrade = Number(v);
			paintScreens();
		});
		bindRadioGroup("speechGrade", "data-grade", (v) => {
			state.fastEd.speechGrade = Number(v);
			paintScreens();
		});
		bindRadioGroup("eyeGrade", "data-grade", (v) => {
			state.fastEd.eye = Number(v);
			paintScreens();
		});
		bindRadioGroup("neglectGrade", "data-grade", (v) => {
			state.fastEd.neglect = Number(v);
			paintScreens();
		});
		bindRadioGroup("stemiSeg", "data-yn", (v) => {
			state.cardiac.stemi = v;
			paintScreens();
		});
		bindRadioGroup("roscSeg", "data-yn", (v) => {
			state.cardiac.rosc = v === "yes";
			paintScreens();
		});
		bindRadioGroup("cpainSeg", "data-yn", (v) => {
			state.cardiac.chestPain = v === "yes";
			paintScreens();
		});
		on($("traumaChips"), "click", (e) => {
			const c = e.target.closest("[data-crit]");
			if (!c) return;
			const k = c.dataset.crit, list = state.trauma.criteria, i = list.indexOf(k);
			if (i === -1) list.push(k);
			else list.splice(i, 1);
			c.classList.toggle("is-on", i === -1);
			paintScreens();
		});
		on($("burnsPct"), "input", () => paintScreens());
		on($("onsetHours"), "input", () => paintScreens());
		on($("agoChips"), "click", (e) => {
			const c = e.target.closest("[data-ago]");
			if (!c) return;
			const v = Number(c.dataset.ago), was = state.handover.ago === v;
			state.handover.ago = was ? null : v;
			$$("#agoChips .chip").forEach((x) => x.classList.toggle("is-on", !was && x === c));
		});
		on($("treatChips"), "click", (e) => {
			const c = e.target.closest("[data-treat]");
			if (!c) return;
			const k = c.dataset.treat, list = state.handover.treatment, i = list.indexOf(k);
			if (i === -1) list.push(k);
			else list.splice(i, 1);
			c.classList.toggle("is-on", i === -1);
		});
		function screenInput() {
			return {
				face: state.fastState.face,
				arm: state.fastState.arm,
				speech: state.fastState.speech,
				armGrade: state.fastEd.armGrade,
				speechGrade: state.fastEd.speechGrade,
				eye: state.fastEd.eye,
				neglect: state.fastEd.neglect,
				onsetHours: $("onsetHours") ? $("onsetHours").value : "",
				stemi: state.cardiac.stemi,
				rosc: state.cardiac.rosc,
				chestPain: state.cardiac.chestPain,
				criteria: state.trauma.criteria,
				burns: $("burnsPct") ? $("burnsPct").value : ""
			};
		}
		function paintVerdict(id, v) {
			const el = $(id);
			if (!el || !v) return;
			el.textContent = v.text;
			el.className = "screen-result tone-" + v.level;
		}
		function paintScreens() {
			const armRow = $("armGradeRow");
			if (armRow) armRow.hidden = !state.fastState.arm;
			const spRow = $("speechGradeRow");
			if (spRow) spRow.hidden = !state.fastState.speech;
			const x = screenInput();
			paintVerdict("strokeResult", strokeVerdict(fastEdScore(x), x.onsetHours));
			paintVerdict("cardiacResult", cardiacVerdict(x.stemi, x.rosc));
			paintVerdict("traumaResult", traumaVerdict(x.criteria, x.burns));
		}
		function extraPayload(payload) {
			const out = {};
			const scr = buildScreen(state.selected.category, screenInput());
			if (scr) out.screen = scr;
			const h = {
				minutes_ago: state.handover.ago,
				mechanism: toTextOrNull($("mechanism") && $("mechanism").value),
				injuries: toTextOrNull($("injuries") && $("injuries").value),
				treatment: state.handover.treatment.slice()
			};
			if (h.minutes_ago != null || h.mechanism || h.injuries || h.treatment.length) out.handover = h;
			const imgs = (payload.images || []).map((src, i) => ({
				src,
				tag: state.imageTags[i] || "other"
			}));
			imgs.sort((a, b) => (a.tag === "ecg" ? 0 : 1) - (b.tag === "ecg" ? 0 : 1));
			out.images = imgs.map((x) => x.src);
			out.image_tags = imgs.map((x) => x.tag);
			if (state.mci && state.mci.id && state.mci.tag) {
				out.incident_id = state.mci.id;
				if (state.mci.triage) out.mci_triage = state.mci.triage;
			}
			return out;
		}
		state.mci = {
			list: [],
			id: null,
			tag: true,
			triage: null,
			at: 0
		};
		async function loadIncidents(force) {
			if (state.demo || !auth || !auth.token) {
				paintIncident();
				return;
			}
			if (!force && Date.now() - state.mci.at < 6e4) {
				paintIncident();
				return;
			}
			state.mci.at = Date.now();
			try {
				const b = await fetchIncidents(fetcher, env.apiRoot, auth.token, hereNow());
				state.mci.list = b.incidents || [];
				if (!state.mci.list.some((i) => i.incident_id === state.mci.id)) {
					state.mci.id = state.mci.list.length ? state.mci.list[0].incident_id : null;
					state.mci.tag = true;
				}
			} catch (_) {}
			paintIncident();
		}
		function paintIncident() {
			const card = $("mciCard");
			if (!card) return;
			const inc = state.mci.list.find((i) => i.incident_id === state.mci.id);
			card.hidden = !inc;
			if (!inc) return;
			const t = $("mciText");
			if (t) t.textContent = inc.name + " · " + inc.kind_label + (inc.distance_km != null ? " · " + inc.distance_km + " km away" : "") + ". Tag each patient from it so the control room can spread them across hospitals.";
			const tag = $("mciTag");
			if (tag) tag.checked = !!state.mci.tag;
			const seg = $("mciTriage");
			if (seg) seg.hidden = !state.mci.tag;
			const lab = $("mciTriageLabel");
			if (lab) lab.hidden = !state.mci.tag;
			$$("#mciTriage [data-triage]").forEach((b) => {
				const onNow = b.dataset.triage === state.mci.triage;
				b.classList.toggle("is-on", onNow);
				b.setAttribute("aria-checked", onNow ? "true" : "false");
			});
			card.classList.toggle("is-tagged", !!state.mci.tag);
		}
		on($("mciTag"), "change", (e) => {
			state.mci.tag = !!e.target.checked;
			paintIncident();
		});
		on($("mciTriage"), "click", (e) => {
			const b = e.target.closest("[data-triage]");
			if (!b) return;
			state.mci.triage = state.mci.triage === b.dataset.triage ? null : b.dataset.triage;
			paintIncident();
		});
		bindRadioGroup("editGender", "data-value", () => {});
		bindRadioGroup("editConsciousness", "data-value", () => {});
		on($("bloodChips"), "click", (e) => {
			const chip = e.target.closest(".chip");
			if (!chip) return;
			const wasOn = chip.classList.contains("is-on");
			$$("#bloodChips .chip").forEach((c) => c.classList.remove("is-on"));
			if (wasOn) state.selected.bloodGroup = null;
			else {
				chip.classList.add("is-on");
				state.selected.bloodGroup = chip.dataset.blood;
			}
		});
		on($("editBloodRow"), "click", (e) => {
			const chip = e.target.closest(".chip");
			if (!chip) return;
			const wasOn = chip.classList.contains("is-on");
			$$("#editBloodRow .chip").forEach((c) => c.classList.remove("is-on"));
			if (!wasOn) chip.classList.add("is-on");
		});
		function bindFillChips(containerId, dataKey, targetId, after) {
			on($(containerId), "click", (e) => {
				const chip = e.target.closest(".chip");
				if (!chip) return;
				$$("#" + containerId + " .chip").forEach((c) => c.classList.toggle("is-on", c === chip));
				const target = $(targetId);
				if (target) target.value = chip.dataset[dataKey];
				if (after) after(chip.dataset[dataKey]);
			});
		}
		bindFillChips("etaChips", "eta", "eta");
		bindFillChips("onsetChips", "onset", "onsetHours");
		bindFillChips("radiusChips", "radius", "radiusKm", (v) => setRadius(v));
		function setRadius(value) {
			const n = toNumberOrNull(value);
			if (n === null) return;
			state.selected.radiusKm = n;
			const out = $("radiusOut");
			if (out) out.textContent = n + " km";
			$$("#radiusChips .chip").forEach((c) => c.classList.toggle("is-on", toNumberOrNull(c.dataset.radius) === n));
		}
		on($("radiusKm"), "input", (e) => setRadius(e.target.value));
		on($("notes"), "input", (e) => {
			const count = $("notesCount");
			if (count) count.textContent = String(e.target.value.length) + " / 160";
		});
		on($("ambulanceId"), "change", (e) => {
			try {
				storage.setItem("goldenhour.ambulanceId", e.target.value);
			} catch (_) {}
		});
		try {
			const savedUnit = storage.getItem("goldenhour.ambulanceId");
			if (savedUnit && $("ambulanceId")) $("ambulanceId").value = savedUnit;
		} catch (_) {}
		function renderAgeBands(containerId) {
			const wrap = $(containerId);
			if (!wrap) return;
			wrap.textContent = "";
			AGE_BANDS.forEach((band) => {
				const b = doc.createElement("button");
				b.type = "button";
				b.className = "band";
				b.setAttribute("role", "radio");
				b.setAttribute("aria-checked", "false");
				b.setAttribute("data-age-band", band.id);
				if (band.value !== null) b.setAttribute("data-age", String(band.value));
				const label = doc.createElement("b");
				label.textContent = band.label;
				const hint = doc.createElement("small");
				hint.textContent = band.hint;
				b.appendChild(label);
				b.appendChild(hint);
				wrap.appendChild(b);
			});
		}
		function paintAgeBands(containerId, bandId) {
			$$("#" + containerId + " .band").forEach((b) => {
				const isOn = b.dataset.ageBand === bandId;
				b.classList.toggle("is-on", isOn);
				b.setAttribute("aria-checked", isOn ? "true" : "false");
				b.tabIndex = isOn ? 0 : -1;
			});
		}
		function setAgeBand(bandId, opts) {
			const band = ageBandById(bandId);
			if (!band) return;
			state.selected.ageBand = band.id;
			if (!opts || opts.touched !== false) state.touched.age = true;
			const field = $("age");
			if (field) field.value = band.value === null ? "" : String(band.value);
			paintAgeBands("ageChips", band.id);
			syncTraumaSigns();
			markAnswered();
			refreshNeeds();
		}
		on($("ageChips"), "click", (e) => {
			const b = e.target.closest(".band");
			if (b) setAgeBand(b.dataset.ageBand);
		});
		["ageChips", "editAgeChips"].forEach((id) => {
			on($(id), "keydown", (e) => {
				if (![
					"ArrowRight",
					"ArrowDown",
					"ArrowLeft",
					"ArrowUp",
					"Home",
					"End"
				].includes(e.key)) return;
				const buttons = Array.from($(id).querySelectorAll(".band"));
				const index = buttons.indexOf(e.target.closest(".band"));
				if (index < 0) return;
				e.preventDefault();
				const next = e.key === "Home" ? 0 : e.key === "End" ? buttons.length - 1 : (index + (["ArrowRight", "ArrowDown"].includes(e.key) ? 1 : -1) + buttons.length) % buttons.length;
				buttons[next].click();
				buttons[next].focus();
			});
		});
		function markAnswered() {
			const age = $("ageChips");
			const sex = $("genderSeg");
			if (age) age.classList.toggle("needs-answer", !state.touched.age);
			if (sex) sex.classList.toggle("needs-answer", !state.touched.gender);
		}
		const VITAL_FIELDS = [
			["systolicBp", "sysChip"],
			["diastolicBp", "diaChip"],
			["heartRate", "hrChip"],
			["respRate", "rrChip"],
			["spo2", "spo2Chip"],
			["glucose", "glcChip"]
		];
		const BAND_WORD = {
			good: "Normal",
			caution: "Caution",
			critical: "Critical"
		};
		const VITAL_PREFIX = {
			systolicBp: "Systolic ",
			diastolicBp: "Diastolic "
		};
		const QUIET_WHEN_GOOD = ["systolicBp", "diastolicBp"];
		function paintVital(inputId, chipId) {
			const input = $(inputId);
			const chip = $(chipId);
			if (!input || !chip) return;
			const raw = input.value;
			const prefix = VITAL_PREFIX[inputId] || "";
			input.classList.remove("in-good", "in-caution", "in-critical", "in-range");
			if (toNumberOrNull(raw) === null) {
				chip.hidden = true;
				chip.textContent = "";
				chip.className = "chip-state";
				return;
			}
			if (isOutOfRange(inputId, raw)) {
				chip.hidden = false;
				chip.className = "chip-state state-range";
				chip.textContent = prefix ? prefix + "out of range" : "Check value";
				input.classList.add("in-range");
				return;
			}
			const band = getBandFor(inputId, raw);
			if (!band) {
				chip.hidden = true;
				chip.textContent = "";
				chip.className = "chip-state";
				return;
			}
			input.classList.add("in-" + band);
			if (band === "good" && QUIET_WHEN_GOOD.indexOf(inputId) !== -1) {
				chip.hidden = true;
				chip.textContent = "";
				chip.className = "chip-state";
				return;
			}
			chip.hidden = false;
			chip.className = "chip-state state-" + band;
			chip.textContent = prefix ? prefix + BAND_WORD[band].toLowerCase() : BAND_WORD[band];
		}
		function syncTraumaSigns() {
			const num = (id) => $(id) && !isOutOfRange(id, $(id).value) ? toNumberOrNull($(id).value) : null;
			const sbp = num("systolicBp"), rr = num("respRate"), age = num("age");
			const now = {
				sbp_under_90: sbp !== null && sbp < 90 && !(age !== null && age < 10),
				rr_abnormal: rr !== null && (rr < 10 || rr > 29)
			};
			let changed = false;
			Object.keys(now).forEach((k) => {
				if (now[k] === !!state.autoCrit[k]) return;
				state.autoCrit[k] = now[k];
				const list = state.trauma.criteria, i = list.indexOf(k);
				if (now[k] && i === -1) {
					list.push(k);
					changed = true;
				}
				if (!now[k] && i !== -1) {
					list.splice(i, 1);
					changed = true;
				}
				const chip = $("traumaChips") && $("traumaChips").querySelector("[data-crit=\"" + k + "\"]");
				if (chip) chip.classList.toggle("is-on", list.indexOf(k) !== -1);
			});
			if (changed) paintScreens();
		}
		function readVitals() {
			const out = {};
			VITAL_FIELDS.forEach(([inputId]) => {
				const el = $(inputId);
				out[inputId] = el ? el.value : "";
			});
			return out;
		}
		VITAL_FIELDS.forEach(([inputId, chipId]) => {
			on($(inputId), "input", () => {
				paintVital(inputId, chipId);
				paintBpSummary();
				syncTraumaSigns();
				refreshNeeds();
			});
		});
		function repaintAllVitals() {
			VITAL_FIELDS.forEach(([i, c]) => paintVital(i, c));
			paintBpSummary();
			syncTraumaSigns();
		}
		function paintBpSummary() {
			const chip = $("bpChip");
			if (!chip) return;
			const sys = $("systolicBp") ? $("systolicBp").value : "";
			const dia = $("diastolicBp") ? $("diastolicBp").value : "";
			if (toNumberOrNull(sys) === null && toNumberOrNull(dia) === null) {
				chip.hidden = true;
				chip.textContent = "";
				chip.className = "chip-state";
				return;
			}
			if (isOutOfRange("systolicBp", sys) || isOutOfRange("diastolicBp", dia)) {
				chip.hidden = false;
				chip.className = "chip-state state-range";
				chip.textContent = "Check value";
				return;
			}
			const bands = [getBandFor("systolicBp", sys), getBandFor("diastolicBp", dia)].filter(Boolean);
			if (!bands.length) {
				chip.hidden = true;
				chip.textContent = "";
				chip.className = "chip-state";
				return;
			}
			const worst = bands.indexOf("critical") !== -1 ? "critical" : bands.indexOf("caution") !== -1 ? "caution" : "good";
			chip.hidden = false;
			chip.className = "chip-state state-" + worst;
			chip.textContent = BAND_WORD[worst];
		}
		const NEED_BUTTONS = {
			ventilator: "needVent",
			blood: "needBlood",
			imaging: "needImaging",
			ot: "needOt",
			cathlab: "needCath"
		};
		function refreshNeeds() {
			if (state.needsTouched) return paintNeeds();
			const v = readVitals();
			state.needs = deriveNeeds({
				category: state.selected.category,
				consciousness: state.selected.consciousness,
				vitals: {
					spo2: v.spo2,
					systolic_bp: v.systolicBp
				}
			});
			paintNeeds();
		}
		function paintNeeds() {
			Object.keys(NEED_BUTTONS).forEach((key) => {
				const b = $(NEED_BUTTONS[key]);
				if (!b) return;
				b.classList.toggle("is-on", !!state.needs[key]);
				b.setAttribute("aria-pressed", state.needs[key] ? "true" : "false");
			});
		}
		on($("needsChips"), "click", (e) => {
			const chip = e.target.closest(".chip");
			if (!chip) return;
			const key = chip.dataset.need;
			if (!(key in state.needs)) return;
			state.needs[key] = !state.needs[key];
			state.needsTouched = true;
			paintNeeds();
		});
		function setLocation(fix) {
			state.location = {
				lat: fix.lat,
				lng: fix.lng,
				accuracy: fix.accuracy === void 0 ? null : fix.accuracy,
				source: fix.source,
				status: "ready"
			};
			const box = $("locBox");
			const measured = fix.source === "gps";
			if (box) box.className = "locbox " + (measured || fix.source === "demo" ? "loc-ready" : "loc-manual");
			const status = $("locationStatus");
			const meta = $("locationMeta");
			if (status) status.textContent = fix.source === "gps" ? "GPS fix ready" : fix.source === "demo" ? "Demo position locked" : fix.source === "last-known" ? "Using the last fix from this shift" : "Using coordinates set by hand";
			if (meta) meta.textContent = measured && fix.accuracy != null ? "±" + Math.round(fix.accuracy) + " m · " + fix.lat.toFixed(4) + ", " + fix.lng.toFixed(4) : fix.lat.toFixed(4) + ", " + fix.lng.toFixed(4) + " · " + (SOURCE_LABELS[fix.source] || fix.source);
			const fallback = $("locFallback");
			if (fallback) fallback.hidden = true;
			const retry = $("locRetryBtn");
			if (retry) retry.hidden = true;
			refreshSubmitHint();
		}
		function setLocationFailed(message) {
			state.location = {
				lat: null,
				lng: null,
				accuracy: null,
				source: null,
				status: "unavailable"
			};
			const box = $("locBox");
			if (box) box.className = "locbox loc-error";
			const status = $("locationStatus");
			if (status) status.textContent = message;
			const meta = $("locationMeta");
			if (meta) meta.textContent = "No position yet";
			const retry = $("locRetryBtn");
			if (retry) retry.hidden = false;
			renderFallbackChips();
			const fallback = $("locFallback");
			if (fallback) fallback.hidden = false;
			refreshSubmitHint();
		}
		function renderFallbackChips() {
			const wrap = $("locFallbackChips");
			if (!wrap) return;
			wrap.textContent = "";
			const last = readLastFix(storage, Date.now());
			if (last) {
				const b = doc.createElement("button");
				b.type = "button";
				b.className = "chip chip-xs";
				b.textContent = "Last fix · " + describeAge(last.age);
				b.addEventListener("click", () => setLocation({
					lat: last.lat,
					lng: last.lng,
					accuracy: null,
					source: "last-known"
				}));
				wrap.appendChild(b);
			}
			const preset = env.fallbackOrigin;
			if (preset && toNumberOrNull(preset.lat) !== null) {
				const b = doc.createElement("button");
				b.type = "button";
				b.className = "chip chip-xs";
				b.textContent = preset.label || "Use city centre";
				b.addEventListener("click", () => setLocation({
					lat: Number(preset.lat),
					lng: Number(preset.lng),
					accuracy: null,
					source: "manual"
				}));
				wrap.appendChild(b);
			}
		}
		function useTypedCoordinates() {
			const coords = validCoords($("manualLat") && $("manualLat").value, $("manualLng") && $("manualLng").value);
			if (!coords) {
				toast("Those coordinates are not valid — check the latitude and longitude");
				return false;
			}
			setLocation({
				lat: coords.lat,
				lng: coords.lng,
				accuracy: null,
				source: "manual"
			});
			return true;
		}
		on($("useManualBtn"), "click", useTypedCoordinates);
		function locate() {
			if (state.demo) {
				setLocation({
					lat: 12.9716,
					lng: 77.5946,
					accuracy: null,
					source: "demo"
				});
				return;
			}
			const geo = isCapacitorRuntime(win) ? { getCurrentPosition: (success, failure, options) => {
				Geolocation.requestPermissions({ permissions: ["location"] }).then((permission) => {
					if (permission.location !== "granted") throw new Error("Precise location permission is required");
					return Geolocation.getCurrentPosition(options);
				}).then(success, failure);
			} } : win.navigator && win.navigator.geolocation;
			if (!geo || typeof geo.getCurrentPosition !== "function") {
				setLocationFailed(noGeolocationMessage());
				return;
			}
			state.location.status = "locating";
			const status = $("locationStatus");
			if (status) status.textContent = "Locating device…";
			try {
				geo.getCurrentPosition((pos) => {
					const c = pos && pos.coords;
					const coords = validCoords(c && c.latitude, c && c.longitude);
					if (!coords) {
						setLocationFailed("The device returned an impossible position. Pick a starting point below.");
						return;
					}
					const accuracy = toNumberOrNull(c.accuracy);
					setLocation({
						lat: coords.lat,
						lng: coords.lng,
						accuracy,
						source: "gps"
					});
					writeLastFix(storage, {
						lat: coords.lat,
						lng: coords.lng,
						accuracy
					});
				}, (err) => setLocationFailed(describeGeoError(err)), {
					enableHighAccuracy: true,
					timeout: 8e3,
					maximumAge: 5e3
				});
			} catch (err) {
				setLocationFailed(noGeolocationMessage());
			}
		}
		on($("locRetryBtn"), "click", locate);
		function hasUsableLocation() {
			return state.location.status === "ready" && state.location.lat !== null && state.location.lng !== null;
		}
		function blockingReason() {
			if (state.selected.caseTypeId === null) return "Pick a case type to broadcast";
			if (!hasUsableLocation()) return "A position is needed before this can be sent";
			return null;
		}
		function refreshSubmitHint() {
			const hint = $("submitHint");
			const btn = $("submitBtn");
			if (!hint) return;
			const blocked = blockingReason();
			if (blocked) {
				hint.className = "submit-hint is-bad";
				hint.textContent = blocked;
			} else {
				hint.className = "submit-hint is-ok";
				const src = state.location.source;
				hint.textContent = "Ready to broadcast · " + (src === "gps" ? "GPS" + (state.location.accuracy != null ? " ±" + Math.round(state.location.accuracy) + " m" : "") : src === "demo" ? "demo position" : src === "last-known" ? "recalled fix, set by hand" : "position set by hand");
			}
			if (btn) btn.disabled = false;
		}
		function renderPhotos() {
			const grid = $("photoGrid");
			const count = $("photoCount");
			const add = $("addPhotoBtn");
			if (!grid) return;
			grid.querySelectorAll(".photo-tile").forEach((el) => el.remove());
			state.images.forEach((src, index) => {
				const tile = doc.createElement("div");
				tile.className = "photo-tile";
				const img = doc.createElement("img");
				img.alt = "Attached photo " + (index + 1);
				img.src = src;
				const remove = doc.createElement("button");
				remove.type = "button";
				remove.className = "photo-remove";
				remove.setAttribute("aria-label", "Remove photo " + (index + 1));
				remove.textContent = "×";
				remove.addEventListener("click", () => {
					state.images.splice(index, 1);
					state.imageTags.splice(index, 1);
					renderPhotos();
				});
				const tag = doc.createElement("select");
				tag.className = "photo-tag" + (state.imageTags[index] === "ecg" ? " is-ecg" : "");
				tag.setAttribute("aria-label", "What photo " + (index + 1) + " shows");
				[
					["other", "Photo"],
					["ecg", "ECG"],
					["scene", "Scene"],
					["wound", "Wound"],
					["medicine", "Medicine"]
				].forEach(([v, l]) => {
					const o = doc.createElement("option");
					o.value = v;
					o.textContent = l;
					tag.appendChild(o);
				});
				tag.value = state.imageTags[index] || "other";
				tag.addEventListener("change", () => {
					state.imageTags[index] = tag.value;
					tag.classList.toggle("is-ecg", tag.value === "ecg");
				});
				tile.appendChild(img);
				tile.appendChild(remove);
				tile.appendChild(tag);
				grid.insertBefore(tile, add || null);
			});
			if (count) count.textContent = state.images.length + " / 4";
			if (add) add.hidden = state.images.length >= 4;
		}
		async function addImage(dataUrl) {
			if (!dataUrl || state.images.length >= 4) return false;
			state.images.push(dataUrl);
			renderPhotos();
			return true;
		}
		on($("addPhotoBtn"), "click", () => {
			if (state.images.length >= 4) {
				toast("Four photos is the limit");
				return;
			}
			openOverlay("photoSheet");
		});
		on($("photoCameraBtn"), "click", () => {
			closeOverlay("photoSheet");
			const i = $("cameraInput");
			if (i) i.click();
		});
		on($("photoGalleryBtn"), "click", () => {
			closeOverlay("photoSheet");
			const i = $("photoInput");
			if (i) i.click();
		});
		async function ingestFiles(e) {
			const files = Array.prototype.slice.call(e.target.files || []);
			let skipped = 0;
			for (const file of files) {
				if (state.images.length >= 4) {
					skipped++;
					continue;
				}
				try {
					await addImage(await compressImage(file, 1280));
				} catch (_) {
					toast("That photo could not be read");
				}
			}
			if (skipped) toast(skipped + " photo" + (skipped === 1 ? "" : "s") + " skipped — four is the limit");
			e.target.value = "";
		}
		on($("photoInput"), "change", ingestFiles);
		on($("cameraInput"), "change", ingestFiles);
		function compressImage(file, maxSide) {
			return new Promise((resolve, reject) => {
				const reader = new win.FileReader();
				reader.onerror = () => reject(/* @__PURE__ */ new Error("read failed"));
				reader.onload = () => {
					const raw = reader.result;
					let canvas;
					try {
						canvas = doc.createElement("canvas");
					} catch (_) {
						return resolve(raw);
					}
					if (!canvas.getContext) return resolve(raw);
					const img = new win.Image();
					img.onerror = () => resolve(raw);
					img.onload = () => {
						try {
							const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
							canvas.width = Math.round(img.width * scale);
							canvas.height = Math.round(img.height * scale);
							canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
							resolve(canvas.toDataURL("image/jpeg", .72));
						} catch (_) {
							resolve(raw);
						}
					};
					img.src = raw;
				};
				reader.readAsDataURL(file);
			});
		}
		function collectForm() {
			const v = readVitals();
			return {
				caseTypeId: state.selected.caseTypeId,
				category: state.selected.category,
				age: $("age") ? $("age").value : "",
				gender: state.selected.gender,
				bloodGroup: state.selected.bloodGroup,
				systolicBp: v.systolicBp,
				diastolicBp: v.diastolicBp,
				heartRate: v.heartRate,
				respRate: v.respRate,
				spo2: v.spo2,
				glucose: v.glucose,
				consciousness: state.selected.consciousness,
				lat: state.location.lat,
				lng: state.location.lng,
				accuracy: state.location.accuracy,
				originSource: state.location.source,
				radiusKm: state.selected.radiusKm,
				images: state.images,
				eta: $("eta") ? $("eta").value : "",
				notes: $("notes") ? $("notes").value : "",
				ambulanceId: auth && auth.ambulance ? auth.ambulance.registration : $("ambulanceId") ? $("ambulanceId").value : "",
				face: state.fastState.face,
				arm: state.fastState.arm,
				speech: state.fastState.speech,
				onsetHours: $("onsetHours") ? $("onsetHours").value : ""
			};
		}
		async function submitLoop() {
			const blocked = blockingReason();
			if (blocked) {
				toast(state.selected.caseTypeId === null ? "Pick a case type first" : blocked);
				refreshSubmitHint();
				return null;
			}
			const payload = buildPayload(collectForm());
			Object.assign(payload, extraPayload(payload));
			state.familyPhone = toTextOrNull($("familyPhone") && $("familyPhone").value);
			win.__GH_LAST_PAYLOAD = payload;
			state.lastPayload = payload;
			const btn = $("submitBtn");
			if (btn) {
				btn.disabled = true;
				btn.classList.add("is-loading");
			}
			const crid = state.lastClientRequestId || "cr-" + Date.now() + "-" + Math.floor(Math.random() * 1e6).toString(36);
			state.lastClientRequestId = crid;
			try {
				const res = await transport.broadcast(payload, crid);
				beginCase(res.id);
				state.caseFamilyPhone = state.familyPhone;
				state.lastResponse = res;
				state.activeCaseCode = res.id;
				state.lastClientRequestId = null;
				setNetPill(state.demo ? "demo" : "live");
				recordCase(res, payload, "PENDING");
				openSuccess(res, payload);
				startPolling(res.id);
				followCase(res.id);
				resetForNewCase();
				return res;
			} catch (err) {
				if (err && err.network && !state.demo) queueForLater(payload, err);
				else showError(err && err.message || "The server refused this case.");
				return null;
			} finally {
				if (btn) {
					btn.disabled = false;
					btn.classList.remove("is-loading");
				}
			}
		}
		function queueForLater(payload, err) {
			const queued = outbox.enqueue(payload);
			if (!queued) {
				showError("No signal, and this case could not be queued on the device. Please retry.");
				return;
			}
			setNetPill("offline");
			renderOutbox();
			const info = $("outboxInfo");
			if (info) info.textContent = "No signal. This case is queued and sends itself the moment you have a connection.";
			$("successOverlay").hidden = true;
			openOverlay("outboxOverlay");
			recordCase({ id: queued.id }, payload, "QUEUED");
			resetForNewCase();
		}
		on($("submitBtn"), "click", () => {
			submitLoop();
		});
		const overlayReturn = {};
		function openOverlay(id) {
			const el = $(id);
			if (!el) return;
			overlayReturn[id] = doc.activeElement;
			el.hidden = false;
			const focusable = el.querySelector("button, [href], input, select, textarea");
			if (focusable && typeof focusable.focus === "function") try {
				focusable.focus({ preventScroll: true });
			} catch (_) {
				focusable.focus();
			}
		}
		function closeOverlay(id) {
			const el = $(id);
			if (!el || el.hidden) return;
			el.hidden = true;
			if ((id === "successOverlay" || id === "outboxOverlay") && state.view === "new") showView("home");
			const back = overlayReturn[id];
			overlayReturn[id] = null;
			if (back && doc.contains(back) && typeof back.focus === "function") try {
				back.focus({ preventScroll: true });
			} catch (_) {
				back.focus();
			}
		}
		function topOverlay() {
			return $$(".overlay").filter((el) => !el.hidden).pop() || null;
		}
		on(doc, "click", (e) => {
			const x = e.target.closest && e.target.closest("[data-close]");
			if (x) closeOverlay(x.getAttribute("data-close"));
		});
		on(doc, "keydown", (e) => {
			if (e.key !== "Escape") return;
			const open = topOverlay();
			if (open && open.id) {
				closeOverlay(open.id);
				e.preventDefault();
			}
		});
		function openSuccess(res, payload) {
			const overlay = $("successOverlay");
			const info = $("broadcastInfo");
			if (info) {
				const count = Number(res.hospitals_notified) || 0;
				info.textContent = "Sent to " + count + " nearby hospital" + (count === 1 ? "" : "s") + " within " + payload.broadcast_radius_km + " km.";
			}
			updateStatusChip({ status: "PENDING" });
			paintCallAhead(res.call_ahead, Number(res.hospitals_notified) || 0);
			const accepted = $("acceptedBox");
			if (accepted) accepted.hidden = true;
			["callBtn", "navBtn"].forEach((id) => {
				const el = $(id);
				if (el) el.hidden = true;
			});
			$("errorOverlay").hidden = true;
			if (overlay) openOverlay("successOverlay");
		}
		function showError(message) {
			const el = $("errorMessage");
			if (el) el.textContent = message || "The case could not be sent.";
			$("successOverlay").hidden = true;
			openOverlay("errorOverlay");
		}
		on($("backBtn"), "click", () => closeOverlay("errorOverlay"));
		on($("retryBtn"), "click", () => {
			closeOverlay("errorOverlay");
			submitLoop();
		});
		on($("newRequestBtn"), "click", () => {
			closeOverlay("successOverlay");
			resetForNewCase();
			showView("new");
		});
		on($("retryConnBtn"), "click", () => {
			$("demoBanner").hidden = true;
			loadCaseTypes();
		});
		on($("outboxPill"), "click", () => openOverlay("outboxOverlay"));
		on($("tryFlushBtn"), "click", () => flushOutbox());
		on($("discardQueuedBtn"), "click", () => {
			caseBook.all().filter((c) => c.status === "QUEUED").forEach((c) => caseBook.remove(c.case_code));
			outbox.clear();
			renderOutbox();
			closeOverlay("outboxOverlay");
			renderHome();
		});
		function paintCancel(status) {
			const waiting = status === "PENDING" && !!state.activeCaseCode;
			if ($("cancelAlertBtn")) $("cancelAlertBtn").hidden = !waiting || !$("cancelAsk").hidden;
			if (!waiting && $("cancelAsk")) $("cancelAsk").hidden = true;
		}
		function askCancel(open) {
			$("cancelAsk").hidden = !open;
			$("cancelAlertBtn").hidden = open;
			$("cancelAskState").hidden = true;
			$(open ? "cancelNoBtn" : "cancelAlertBtn").focus();
			if (open) $("cancelAsk").scrollIntoView({ block: "nearest" });
		}
		on($("cancelAlertBtn"), "click", () => askCancel(true));
		on($("cancelNoBtn"), "click", () => askCancel(false));
		on($("cancelYesBtn"), "click", async () => {
			const code = state.activeCaseCode, btn = $("cancelYesBtn"), say = $("cancelAskState");
			if (!code) return;
			btn.disabled = true;
			say.hidden = true;
			try {
				const body = await cancelAlert(fetcher, env.apiRoot, code, crewTokenFor(code));
				if (code === state.activeCaseCode) {
					applyStatus(body);
					renderHome();
				}
				toast("Alert cancelled");
			} catch (e) {
				const now = e && e.body && e.body.case;
				if (e && e.status === 409 && now) {
					if (code === state.activeCaseCode) applyStatus(now);
					toast(now.status === "ACCEPTED" ? "Not cancelled: a hospital has already accepted this patient" : "This alert has already ended");
				} else {
					say.textContent = e && e.network ? "No signal. The alert is NOT cancelled. Try again." : "The alert is NOT cancelled. Try again.";
					say.hidden = false;
				}
			} finally {
				btn.disabled = false;
			}
		});
		function updateStatusChip(body) {
			paintCancel(body && body.status);
			const chip = $("statusChip");
			const text = $("statusChipText");
			const accepted = $("acceptedBox");
			if (!chip || !text) return;
			const status = body && body.status;
			if (status === "ACCEPTED" || status === "ARRIVED") {
				paintCallAhead(null, 1);
				paintTransfer(null);
				chip.className = "status-chip status-accepted";
				const name = body.accepted_hospital && body.accepted_hospital.name || body.accepted_by || "a hospital";
				text.textContent = status === "ARRIVED" ? "Arrived at " + name : "Accepted by " + name;
				if (body.accepted_hospital) paintAcceptedHospital(body.accepted_hospital, body.priority);
				return;
			}
			if (status === "EXPIRED" || status === "REJECTED" || status === "CANCELLED") {
				chip.className = "status-chip status-failed";
				text.textContent = status === "CANCELLED" ? "Cancelled" : Number(body.hospitals_notified) === 0 ? "No GoldenHour hospital in range" : "No hospital accepted";
				if (accepted) accepted.hidden = true;
				if (status !== "CANCELLED") paintCallAhead(body.call_ahead, Number(body.hospitals_notified) || 0);
				return;
			}
			chip.className = "status-chip status-pending";
			text.textContent = body && body.transfer ? body.transfer.by === "crew" ? "Diverting — waiting for another hospital…" : "Transferring — waiting for another hospital…" : "Waiting for a hospital to accept…";
			if (accepted) accepted.hidden = true;
			paintTransfer(body && body.transfer);
		}
		let lastTransferAt = null;
		function paintTransfer(t) {
			const box = $("transferNotice");
			if (!box) return;
			if (!t) {
				box.hidden = true;
				return;
			}
			box.hidden = false;
			const crewDiverted = t.by === "crew";
			box.innerHTML = "<b>" + (crewDiverted ? "You diverted away from " + escapeHtml(t.from || "the hospital") : escapeHtml(t.from || "The hospital") + " can no longer take this patient") + "</b><span>" + escapeHtml(t.reason || "") + (t.note ? " — " + escapeHtml(t.note) : "") + "</span><span>" + (t.to ? "Sent to " + escapeHtml(t.to) + ". Waiting for them to accept." : "Offered to nearby hospitals. The first to accept becomes your destination.") + "</span>";
			if (t.at && t.at !== lastTransferAt) {
				lastTransferAt = t.at;
				if (crewDiverted) return;
				toast((t.from || "The hospital") + " cannot take the patient — finding another hospital");
				if (navigator.vibrate) try {
					navigator.vibrate([
						200,
						100,
						200
					]);
				} catch (_) {}
			}
		}
		function paintCallAhead(list, notified) {
			const box = $("callAheadBox"), rows = $("callAheadList"), title = $("callAheadTitle");
			if (!box || !rows) return;
			const items = Array.isArray(list) ? list.filter((h) => h && h.phone) : [];
			if (!items.length) {
				box.hidden = true;
				return;
			}
			if (title) title.textContent = notified === 0 ? "No GoldenHour hospital in range — call ahead" : "Also nearby — call ahead";
			rows.textContent = "";
			items.slice(0, 5).forEach((h) => {
				const row = doc.createElement("div");
				row.className = "call-ahead-row";
				const name = doc.createElement("span");
				name.textContent = h.name;
				const meta = doc.createElement("small");
				meta.textContent = (h.location_quality === "listed" ? "" : "≈ ") + Number(h.distance_km).toFixed(1) + " km" + (h.district ? " · " + h.district : "");
				name.appendChild(meta);
				const call = doc.createElement("a");
				call.href = "tel:" + String(h.phone).split(/[,/]/)[0].replace(/[^\d+]/g, "");
				call.textContent = "Call";
				call.setAttribute("aria-label", "Call " + h.name);
				row.appendChild(name);
				row.appendChild(call);
				rows.appendChild(row);
			});
			box.hidden = false;
		}
		function paintAcceptedHospital(hospital, priority) {
			const box = $("acceptedBox");
			const name = $("acceptedName");
			const meta = $("acceptedMeta");
			if (name) name.textContent = hospital.name || "—";
			if (meta) {
				const bits = [];
				if (priority) bits.push(priority);
				if (hospital.distance_km != null) bits.push(Number(hospital.distance_km).toFixed(1) + " km");
				if (hospital.phone) bits.push("☎ " + hospital.phone);
				meta.textContent = bits.join(" · ");
			}
			if (box) box.hidden = false;
			const call = $("callBtn");
			if (call) {
				if (hospital.phone) {
					call.setAttribute("href", "tel:" + hospital.phone);
					call.hidden = false;
				} else call.hidden = true;
			}
			const nav = $("navBtn");
			if (nav) {
				if (hospital.lat != null && hospital.lng != null) {
					nav.setAttribute("href", mapsUrl(hospital.lat, hospital.lng));
					nav.setAttribute("target", "_blank");
					nav.hidden = false;
				} else nav.hidden = true;
			}
		}
		let heartbeatTimer = null;
		const fetcher = (u, o) => typeof win.fetch === "function" ? win.fetch(u, o) : Promise.reject(/* @__PURE__ */ new Error("No network"));
		function ambulanceSignedOut(message) {
			if (state.demo || !auth) return;
			auth = null;
			writeAuth(storage, null);
			if (heartbeatTimer) {
				clearInterval(heartbeatTimer);
				heartbeatTimer = null;
			}
			const err = $("signinError");
			if (err) {
				err.textContent = message || "This phone was signed out. Enter a new sign-in code from your administrator.";
				err.hidden = false;
			}
			showView("signin");
		}
		async function sendHeartbeat() {
			if (state.demo || !auth) return;
			try {
				const device = await describeDevice(win, storage, isCapacitorRuntime(win));
				const fix = state.lastFix || null;
				const loc = state.location;
				if (fix && fix.lat != null) device.position = {
					lat: fix.lat,
					lng: fix.lng,
					accuracy_m: fix.accuracy != null ? Math.round(fix.accuracy) : null,
					at: new Date(fix.at || Date.now()).toISOString()
				};
				else if (loc && loc.lat != null && loc.source !== "manual") device.position = {
					lat: loc.lat,
					lng: loc.lng,
					accuracy_m: loc.accuracy != null ? Math.round(loc.accuracy) : null
				};
				const b = await heartbeat(fetcher, env.apiRoot, auth.token, device);
				auth.ambulance = b.ambulance;
				writeAuth(storage, auth);
				paintUnit();
			} catch (e) {
				if (isSignedOut(e)) ambulanceSignedOut(e.message);
			}
		}
		function startHeartbeat() {
			if (heartbeatTimer) clearInterval(heartbeatTimer);
			sendHeartbeat();
			heartbeatTimer = setInterval(sendHeartbeat, 3e5);
		}
		on($("signinForm"), "submit", async (e) => {
			e.preventDefault();
			const code = $("signinCode") && $("signinCode").value || "";
			const err = $("signinError"), btn = $("signinBtn");
			if (err) err.hidden = true;
			if (code.replace(/[^0-9a-z]/gi, "").length !== 16) {
				if (err) {
					err.textContent = "The sign-in code has 16 letters and digits.";
					err.hidden = false;
				}
				return;
			}
			if (btn) btn.disabled = true;
			try {
				const b = await signIn(fetcher, env.apiRoot, code, await describeDevice(win, storage, isCapacitorRuntime(win)));
				auth = {
					token: b.token,
					ambulance: b.ambulance
				};
				writeAuth(storage, auth);
				if ($("signinCode")) $("signinCode").value = "";
				showView("home");
				paintUnit();
				startHeartbeat();
				toast("Signed in as " + b.ambulance.registration);
			} catch (ex) {
				if (err) {
					err.textContent = ex.message;
					err.hidden = false;
				}
			} finally {
				if (btn) btn.disabled = false;
			}
		});
		function paintUnit() {
			const signed = !!(auth && auth.ambulance);
			const a = signed ? auth.ambulance : null;
			const show = (id, v) => {
				const el = $(id);
				if (el) el.hidden = !v;
			};
			show("unitSigned", signed);
			show("unitManual", !signed);
			show("crewCard", signed);
			show("deviceCard", false);
			const sub = doc.querySelector(".brand-sub");
			if (sub) sub.textContent = signed ? a.registration + (a.unit_name ? " · " + a.unit_name : "") : "Pre-arrival emergency coordination";
			if (!signed) return;
			const set = (id, v) => {
				const el = $(id);
				if (el) el.textContent = v == null || v === "" ? "—" : String(v);
			};
			set("unitReg", a.registration);
			set("unitType", a.vehicle_type || "Ambulance");
			set("unitName", a.unit_name);
			set("unitOperator", a.operator);
			set("unitBase", a.base_location);
			set("unitSince", a.paired_at ? new Date(a.paired_at).toLocaleString([], {
				day: "numeric",
				month: "short",
				hour: "2-digit",
				minute: "2-digit"
			}) : "—");
			const list = $("crewList");
			if (list) {
				list.textContent = "";
				(a.crew || []).forEach((m, i) => {
					const li = doc.createElement("li");
					li.className = "crew-row";
					const t = doc.createElement("span");
					t.className = "crew-text";
					const b = doc.createElement("b");
					b.textContent = m.name;
					const r = doc.createElement("span");
					r.className = "crew-role";
					r.textContent = m.role;
					t.appendChild(b);
					t.appendChild(r);
					if (m.phone) {
						const ph = doc.createElement("small");
						ph.textContent = m.phone;
						t.appendChild(ph);
					}
					const x = doc.createElement("button");
					x.type = "button";
					x.className = "crew-remove";
					x.setAttribute("aria-label", "Remove " + m.name);
					x.textContent = "×";
					x.addEventListener("click", () => updateCrew((a.crew || []).filter((_, j) => j !== i)));
					li.appendChild(t);
					li.appendChild(x);
					list.appendChild(li);
				});
				if (!(a.crew || []).length) {
					const li = doc.createElement("li");
					li.className = "empty-note";
					li.textContent = "Add who is on this shift.";
					list.appendChild(li);
				}
			}
			const d = a.device || {};
			const rows = [
				["Phone", [d.manufacturer, d.model].filter(Boolean).join(" ") || "—"],
				["System", d.os ? d.os + (d.os_version ? " " + d.os_version : "") : "—"],
				["App", d.app_version ? "GoldenHour " + d.app_version + (d.platform === "android" ? " (Android app)" : " (browser)") : "—"],
				["Screen", d.screen || "—"],
				["Battery", d.battery_pct != null ? Math.round(d.battery_pct) + "%" + (d.charging ? " · charging" : "") : "—"],
				["Network", d.network ? d.network.toUpperCase() : "—"],
				["Location", d.location_permission || "—"],
				["Screen lock", d.screen_lock === true ? "On" : d.screen_lock === false ? "Off" : "—"]
			];
			const lockWarn = $("unitLockWarn");
			if (lockWarn) lockWarn.hidden = d.screen_lock !== false;
			const dl = $("deviceList");
			if (dl) dl.innerHTML = rows.map((r) => "<div class=\"setting-row\"><span class=\"setting-label\">" + escapeHtml(r[0]) + "</span><b class=\"setting-value\">" + escapeHtml(r[1]) + "</b></div>").join("") + (d.screen_lock === false ? "<p class=\"lock-warning\" role=\"note\"><b>This phone has no screen lock.</b> Set a PIN or fingerprint lock in Android Settings → Security, so nobody else can send alerts as this ambulance. GoldenHour adds no extra step before an alert.</p>" : "");
		}
		function escapeHtml(t) {
			return String(t == null ? "" : t).replace(/[&<>"']/g, (c) => ({
				"&": "&amp;",
				"<": "&lt;",
				">": "&gt;",
				"\"": "&quot;",
				"'": "&#39;"
			})[c]);
		}
		async function updateCrew(crew) {
			const err = $("crewError");
			if (err) err.hidden = true;
			try {
				const b = await saveCrew(fetcher, env.apiRoot, auth.token, crew);
				auth.ambulance = b.ambulance;
				writeAuth(storage, auth);
				paintUnit();
				return true;
			} catch (e) {
				if (isSignedOut(e)) {
					ambulanceSignedOut(e.message);
					return false;
				}
				if (err) {
					err.textContent = e.message;
					err.hidden = false;
				}
				return false;
			}
		}
		on($("crewAddBtn"), "click", async () => {
			if (!auth) return;
			const name = ($("crewName").value || "").trim();
			if (!name) {
				const err = $("crewError");
				if (err) {
					err.textContent = "Enter a name.";
					err.hidden = false;
				}
				return;
			}
			const roleBtn = doc.querySelector("#crewRoleSeg .seg-btn.is-on");
			if (await updateCrew((auth.ambulance.crew || []).concat([{
				name,
				role: roleBtn ? roleBtn.dataset.value : "Other",
				phone: ($("crewPhone").value || "").trim() || null
			}]))) {
				$("crewName").value = "";
				$("crewPhone").value = "";
				toast("Crew updated");
			}
		});
		on($("crewRoleSeg"), "click", (e) => {
			const b = e.target.closest(".seg-btn");
			if (!b) return;
			doc.querySelectorAll("#crewRoleSeg .seg-btn").forEach((x) => {
				const onNow = x === b;
				x.classList.toggle("is-on", onNow);
				x.setAttribute("aria-checked", onNow ? "true" : "false");
			});
		});
		on($("unitSignOutBtn"), "click", async () => {
			if (!auth) return;
			if (win.confirm && !win.confirm("Sign this phone out of " + auth.ambulance.registration + "?\n\nYou will need a new code from your administrator to sign in again.")) return;
			try {
				await signOut(fetcher, env.apiRoot, auth.token);
			} catch (_) {}
			ambulanceSignedOut("Signed out. Enter a new sign-in code from your administrator to sign in again.");
		});
		const nav = {
			code: null,
			mode: null,
			hospitalId: null,
			timer: null,
			data: null,
			map: null,
			layers: null,
			userAt: 0,
			fitted: false,
			loading: null,
			resize: null
		};
		function loadLeaflet() {
			if (win.L) return Promise.resolve(win.L);
			if (nav.loading) return nav.loading;
			nav.loading = new Promise((resolve, reject) => {
				const link = doc.createElement("link");
				link.rel = "stylesheet";
				link.href = "vendor/leaflet/leaflet.css";
				doc.head.appendChild(link);
				const sc = doc.createElement("script");
				sc.src = "vendor/leaflet/leaflet.js";
				sc.onload = () => resolve(win.L);
				sc.onerror = () => {
					nav.loading = null;
					reject(/* @__PURE__ */ new Error("map unavailable"));
				};
				doc.head.appendChild(sc);
			});
			return nav.loading;
		}
		function startNav(code) {
			if (state.demo || !code) return;
			const card = $("navCard");
			if (card) card.hidden = false;
			if (nav.code === code && nav.timer && nav.mode === "case") return;
			stopNav(true);
			nav.code = code;
			nav.mode = "case";
			refreshNav();
			nav.timer = setInterval(refreshNav, 15e3);
		}
		function stopNav(keepCard) {
			if (nav.timer) {
				clearInterval(nav.timer);
				nav.timer = null;
			}
			nav.code = null;
			nav.mode = null;
			nav.hospitalId = null;
			nav.data = null;
			nav.fitted = false;
			stopTripWatch();
			if (nav.resize) {
				try {
					nav.resize.disconnect();
				} catch (_) {}
				nav.resize = null;
			}
			if (nav.map) {
				try {
					nav.map.remove();
				} catch (_) {}
				nav.map = null;
				nav.layers = null;
			}
			if (!keepCard) {
				const card = $("navCard");
				if (card) card.hidden = true;
			}
		}
		async function refreshNav() {
			const code = nav.code;
			if (!code) return;
			try {
				const body = nav.mode === "fallback" ? fallbackNavData(await fetchFallback(fetcher, env.apiRoot, code, crewTokenFor(code), hereNow(), nav.hospitalId)) : await fetchRoute(fetcher, env.apiRoot, code, crewTokenFor(code));
				if (nav.code !== code) return;
				nav.data = body;
				paintNav();
			} catch (e) {
				const note = $("navNote");
				if (note) note.textContent = e.network ? "No signal — showing the last route." : "";
			}
		}
		const TURN = {
			left: "←",
			right: "→",
			"slight left": "↖",
			"slight right": "↗",
			"sharp left": "↙",
			"sharp right": "↘",
			uturn: "↶",
			straight: "↑"
		};
		function turnGlyph(step) {
			if (!step) return "↑";
			if (step.type === "arrive") return "⚑";
			if (step.type === "roundabout" || step.type === "rotary") return "⟳";
			return TURN[step.modifier] || "↑";
		}
		function hereFor(d) {
			return state.lastFix || d && d.from || null;
		}
		function measuredHere(d) {
			return state.lastFix || (d && d.from && d.from.source === "gps" ? d.from : null);
		}
		function paintNav() {
			const d = nav.data;
			if (!d) return;
			const r = d.route, here = hereFor(d);
			const setT = (id, v) => {
				const el = $(id);
				if (el) el.textContent = v;
			};
			const remainingM = r ? r.distance_m : d.live && d.live.distance_km != null ? d.live.distance_km * 1e3 : here && d.hospital ? metres(here, d.hospital) : null;
			let etaMin = d.live && d.live.live_eta_minutes != null ? d.live.live_eta_minutes : r ? Math.max(1, Math.round(r.duration_s / 60)) : d.live ? d.live.est_eta_minutes : null;
			if (etaMin == null && remainingM != null) etaMin = Math.max(1, Math.round(remainingM * 1.3 / 1e3 / 25 * 60));
			const placed = !!measuredHere(d);
			setT("navRemain", (placed || remainingM == null ? "" : "≈ ") + formatDistance(remainingM) + (r ? " by road" : ""));
			setT("navEta", etaMin != null ? (placed ? "" : "≈ ") + etaMin + " min" : "—");
			if (etaMin != null) setT("activeEta", etaMin + " min");
			setT("navArrive", etaMin != null ? new Date(Date.now() + etaMin * 6e4).toLocaleTimeString([], {
				hour: "2-digit",
				minute: "2-digit"
			}) : "—");
			const steps = $("navSteps");
			if (steps) steps.innerHTML = r && r.steps ? r.steps.map((st) => "<li><span class=\"nav-glyph\" aria-hidden=\"true\">" + turnGlyph(st) + "</span><span>" + escapeHtml(st.instruction) + "</span><small>" + escapeHtml(formatDistance(st.distance_m)) + "</small></li>").join("") : "";
			const box = $("navStepsBox");
			if (box) box.hidden = !(r && r.steps && r.steps.length);
			const note = $("navNote");
			if (note) note.textContent = !placed ? "No GPS yet. Distance and time are counted from where the alert was sent." : r ? "Route on OpenStreetMap roads, updated as you drive. " + (d.hospital && d.hospital.source === "desk" ? "Ends at the ER desk’s location." : "Ends at the hospital’s address.") : "Road route unavailable — the line shows the direction to the hospital.";
			const hh = d.hospital || {};
			if (hh.lat != null && hh.lng != null) {
				const n = $("navBtn");
				if (n) {
					n.setAttribute("href", mapsUrl(hh.lat, hh.lng));
					n.hidden = false;
				}
			} else if (d.navigate_url) {
				const n = $("navBtn");
				if (n) {
					n.setAttribute("href", d.navigate_url);
					n.hidden = false;
				}
			}
			if (hh.phone) {
				const c = $("callBtn");
				if (c) {
					c.setAttribute("href", "tel:" + String(hh.phone).split(/[,/]/)[0].replace(/[^\d+]/g, ""));
					c.hidden = false;
				}
			}
			if (hh.name) {
				const t = $("tripHospital");
				if (t) t.textContent = hh.name;
			}
			paintNavPosition();
			loadLeaflet().then(drawNavMap).catch(() => {
				const m = $("navMap");
				if (m) m.hidden = true;
			});
		}
		function paintNavPosition() {
			const d = nav.data;
			if (!d) return;
			const here = hereFor(d), r = d.route, placed = measuredHere(d);
			maybeArriving(d, placed);
			const nx = r && placed ? nextStep(r.steps, here) : null;
			const setT = (id, v) => {
				const el = $(id);
				if (el) el.textContent = v;
			};
			if (nx) {
				setT("navNextDist", formatDistance(nx.metres));
				setT("navNextText", nx.step.instruction);
				setT("navTurnIcon", turnGlyph(nx.step));
			} else {
				setT("navNextDist", placed && d.hospital ? formatDistance(metres(placed, d.hospital)) : placed ? "—" : "Waiting for GPS");
				setT("navNextText", "Head to " + (d.hospital && d.hospital.name || "the hospital"));
				setT("navTurnIcon", "↑");
			}
			if (nav.map && nav.layers && here) {
				nav.layers.me.setLatLng([here.lat, here.lng]);
				if (Date.now() - nav.userAt > 2e4 && nav.fitted && !nav.map.getBounds().pad(-.2).contains([here.lat, here.lng])) nav.map.panTo([here.lat, here.lng], { animate: true });
			}
		}
		function drawNavMap(L) {
			const d = nav.data, el = $("navMap");
			if (!d || !el || !L) return;
			el.hidden = false;
			const here = hereFor(d), hosp = d.hospital && d.hospital.lat != null ? [d.hospital.lat, d.hospital.lng] : null;
			if (!nav.map) {
				nav.map = L.map(el, {
					zoomControl: false,
					attributionControl: true
				});
				L.control.zoom({ position: "bottomleft" }).addTo(nav.map);
				cachedTiles(L).addTo(nav.map);
				nav.map.on("dragstart", () => {
					nav.userAt = Date.now();
				});
				const dot = (cls, size) => L.divIcon({
					className: "",
					html: "<div class=\"" + cls + "\"></div>",
					iconSize: [size, size],
					iconAnchor: [size / 2, size / 2]
				});
				nav.layers = {
					casing: L.polyline([], {
						color: "#5A2A06",
						weight: 9,
						opacity: .35
					}).addTo(nav.map),
					route: L.polyline([], {
						color: "#F59E0B",
						weight: 6,
						opacity: .95
					}).addTo(nav.map),
					line: L.polyline([], {
						color: "#D9622B",
						weight: 2,
						dashArray: "6 6"
					}).addTo(nav.map),
					hosp: L.marker(hosp || [0, 0], {
						icon: dot("nav-hosp", 26),
						keyboard: false
					}).addTo(nav.map),
					me: L.marker(here ? [here.lat, here.lng] : [0, 0], {
						icon: dot("nav-me", 22),
						keyboard: false,
						zIndexOffset: 500
					}).addTo(nav.map)
				};
				if (typeof win.ResizeObserver === "function") {
					nav.resize = new win.ResizeObserver(() => {
						if (!nav.map) return;
						try {
							nav.map.invalidateSize();
						} catch (_) {}
						if (!nav.fitted) fitNav(L);
					});
					nav.resize.observe(el);
				}
			}
			const geom = d.route && d.route.geometry ? d.route.geometry : [];
			nav.layers.casing.setLatLngs(geom);
			nav.layers.route.setLatLngs(geom);
			nav.layers.line.setLatLngs(!geom.length && here && hosp ? [[here.lat, here.lng], hosp] : []);
			if (hosp) nav.layers.hosp.setLatLng(hosp).bindTooltip(d.hospital && d.hospital.name || "Hospital");
			if (here) nav.layers.me.setLatLng([here.lat, here.lng]);
			try {
				nav.map.invalidateSize();
			} catch (_) {}
			if (!nav.fitted) fitNav(L);
		}
		const TILE_CACHE = "gh-tiles-v1", TILE_MAX = 2500;
		let tilePuts = 0;
		function cachedTiles(L) {
			const url = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
			const opts = {
				maxZoom: 19,
				attribution: "© OpenStreetMap contributors",
				referrerPolicy: "strict-origin-when-cross-origin"
			};
			if (!win.caches || !win.fetch || !L.TileLayer.extend || state.demo) return L.tileLayer(url, opts);
			return new (L.TileLayer.extend({ createTile(coords, done) {
				const img = doc.createElement("img");
				img.alt = "";
				img.setAttribute("role", "presentation");
				const src = this.getTileUrl(coords);
				const show = (blob) => {
					const u = URL.createObjectURL(blob);
					img.onload = () => {
						URL.revokeObjectURL(u);
						done(null, img);
					};
					img.onerror = () => done(/* @__PURE__ */ new Error("tile"), img);
					img.src = u;
				};
				const plain = () => {
					img.referrerPolicy = "strict-origin-when-cross-origin";
					img.onload = () => done(null, img);
					img.onerror = () => done(/* @__PURE__ */ new Error("tile"), img);
					img.src = src;
				};
				win.caches.open(TILE_CACHE).then((cache) => cache.match(src).then((hit) => {
					if (hit) return hit.blob().then(show);
					return win.fetch(src, {
						mode: "cors",
						referrerPolicy: "strict-origin-when-cross-origin"
					}).then((res) => {
						if (!res.ok) throw new Error("tile " + res.status);
						cache.put(src, res.clone()).then(() => {
							if (++tilePuts % 100 === 0) trimTiles(cache);
						}).catch(() => {});
						return res.blob().then(show);
					});
				})).catch(plain);
				return img;
			} }))(url, opts);
		}
		function trimTiles(cache) {
			cache.keys().then((keys) => {
				const extra = keys.length - TILE_MAX;
				for (let i = 0; i < extra; i++) cache.delete(keys[i]);
			}).catch(() => {});
		}
		function fitNav(L) {
			const d = nav.data, el = $("navMap");
			if (!d || !nav.map || !el || !el.clientWidth || !el.clientHeight) return;
			const here = hereFor(d), hosp = d.hospital && d.hospital.lat != null ? [d.hospital.lat, d.hospital.lng] : null;
			const geom = d.route && d.route.geometry ? d.route.geometry : [];
			const pts = geom.length ? geom : [here ? [here.lat, here.lng] : null, hosp].filter(Boolean);
			if (pts.length > 1) nav.map.fitBounds(L.latLngBounds(pts).pad(.15), { maxZoom: 16 });
			else if (pts.length) nav.map.setView(pts[0], 15);
			nav.fitted = true;
		}
		function tripMode() {
			if (state.demo) return null;
			const cur = caseBook.current();
			if (!cur) return null;
			if (cur.status === "ACCEPTED") return "case";
			if (cur.fallback_active && cur.fallback) return "fallback";
			return null;
		}
		function syncTrip() {
			const mode = tripMode();
			if (mode && state.view !== "trip" && state.view !== "signin") {
				[
					"successOverlay",
					"fallbackOverlay",
					"outboxOverlay"
				].forEach(closeOverlay);
				showView("trip");
			} else if (!mode && state.view === "trip") showView("home");
			paintTrip();
		}
		function paintTrip() {
			const mode = tripMode(), cur = caseBook.current();
			if (!mode || !cur) return;
			const fb = mode === "fallback" ? cur.fallback : null;
			const setT = (id, v) => {
				const el = $(id);
				if (el) el.textContent = v;
			};
			const show = (id, on) => {
				const el = $(id);
				if (el) el.hidden = !on;
			};
			setT("tripCode", cur.case_code);
			setT("tripKind", fb ? "Nearest govt. hospital" : "Accepted — going to");
			const navH = nav.data && nav.data.hospital;
			setT("tripHospital", fb ? fb.name : cur.accepted_by || navH && navH.name || "the hospital");
			const bits = [];
			if (fb) {
				bits.push("No hospital accepted");
				if (fb.district) bits.push(fb.district);
			} else {
				bits.push("Expecting you");
				if (navH && navH.phone) bits.push("☎ " + String(navH.phone).replace(/-/g, "‑"));
			}
			setT("tripMeta", bits.join(" · "));
			show("editPatientBtn", !fb);
			show("delayedBtn", !fb);
			show("divertBtn", !fb);
			show("fallbackAltBtn", !!fb);
			if (fb) {
				const call = $("callBtn");
				if (call) {
					if (fb.phone) {
						call.setAttribute("href", "tel:" + String(fb.phone).split(/[,/]/)[0].replace(/[^\d+]/g, ""));
						call.hidden = false;
					} else call.hidden = true;
				}
				const n = $("navBtn");
				if (n && fb.lat != null) n.setAttribute("href", mapsUrl(fb.lat, fb.lng));
				const tr = $("activeTracking");
				if (tr) tr.hidden = true;
			}
			const arrived = $("arrivedBtn");
			if (arrived) {
				arrived.hidden = false;
				arrived.disabled = false;
			}
			const card = $("navCard");
			if (card) card.hidden = false;
		}
		function paintExtras() {
			const x = state.extras || {};
			const setT = (id, v) => {
				const el = $(id);
				if (el) el.textContent = v;
			};
			const show = (id, on) => {
				const el = $(id);
				if (el) el.hidden = !on;
			};
			show("tripBay", !!x.bay);
			setT("tripBayText", x.bay || "—");
			const teams = (x.teams || []).map((t) => t.label + " " + new Date(t.at).toLocaleTimeString([], {
				hour: "2-digit",
				minute: "2-digit"
			}));
			show("tripTeams", teams.length);
			setT("tripTeams", teams.length ? "Waiting for you: " + teams.join(" · ") : "");
			const PREP = {
				resus: "Resus bay",
				ct: "CT warned",
				blood: "Blood",
				cath: "Cath lab",
				ventilator: "Ventilator",
				theatre: "Theatre",
				specialist: "Specialist"
			};
			const prep = Object.keys(x.prep || {}).map((k) => PREP[k] || k);
			show("tripPrep", prep.length);
			setT("tripPrep", prep.length ? "ER ready: " + prep.join(" · ") : "");
			show("tripEr", !!x.bay || teams.length > 0 || prep.length > 0);
			$$("#crewChecks [data-check]").forEach((c) => c.classList.toggle("is-on", !!(x.crew_checklist || {})[c.dataset.check]));
			const unread = (x.messages || []).filter((m, i) => m.from === "desk" && i >= state.chatSeen).length;
			const badge = $("chatBadge");
			if (badge) {
				badge.hidden = !unread;
				badge.textContent = String(unread);
			}
			if ($("chatOverlay") && !$("chatOverlay").hidden) paintChat();
			if (x.deterioration && x.deterioration.at !== state.deteriorationSeen) {
				state.deteriorationSeen = x.deterioration.at;
				toast("The hospital has been alerted: the patient is getting worse");
			}
			paintFamily();
			paintHandover();
			if ($("arrivingOverlay") && !$("arrivingOverlay").hidden) paintArriving();
		}
		function takeExtras(ex, fromSocket) {
			if (!ex) return;
			const before = state.extras && state.extras.messages ? state.extras.messages.length : 0;
			const bayBefore = state.extras ? state.extras.bay : void 0;
			state.extras = ex;
			const msgs = ex.messages || [];
			if (msgs.length > before && msgs[msgs.length - 1].from === "desk" && (fromSocket || before)) {
				toast("ER: " + msgs[msgs.length - 1].text);
				notifyIfAway("Message from the ER", msgs[msgs.length - 1].text);
				if (win.navigator && win.navigator.vibrate) try {
					win.navigator.vibrate([
						120,
						60,
						120
					]);
				} catch (_) {}
			}
			if (fromSocket && ex.bay && ex.bay !== bayBefore) notifyIfAway("Go to " + ex.bay, "The ER has your bay ready.");
			paintExtras();
		}
		function notifyIfAway(title, body) {
			if (win.document && win.document.visibilityState === "hidden") notify(isCapacitorRuntime(win), title, body);
		}
		function paintChat() {
			const list = $("chatThread");
			if (!list) return;
			const msgs = state.extras && state.extras.messages || [];
			list.innerHTML = msgs.length ? msgs.map((m) => "<li class=\"chat-msg from-" + m.from + "\"><span>" + escapeHtml(m.text) + "</span><small>" + (m.from === "desk" ? "ER" : "You") + " · " + new Date(m.at).toLocaleTimeString([], {
				hour: "2-digit",
				minute: "2-digit"
			}) + "</small></li>").join("") : "<li class=\"chat-empty\">No messages yet.</li>";
			state.chatSeen = msgs.length;
			const badge = $("chatBadge");
			if (badge) badge.hidden = true;
			list.scrollTop = list.scrollHeight;
		}
		async function sendChat(text) {
			const code = state.activeCaseCode, st = $("chatStatus");
			const t = String(text || "").trim();
			if (!t || !code) return;
			if (st) st.textContent = "Sending…";
			try {
				const body = await sendCaseMessage(fetcher, env.apiRoot, code, crewTokenFor(code), t);
				if (st) st.textContent = "";
				if ($("chatInput")) $("chatInput").value = "";
				takeExtras(body.extras);
				paintChat();
			} catch (e) {
				if (st) st.textContent = e && e.network ? "No signal — not sent." : e && e.message || "Not sent.";
			}
		}
		on($("chatBtn"), "click", () => {
			if (state.demo) {
				toast("Demo mode — no ER to message");
				return;
			}
			openOverlay("chatOverlay");
			paintChat();
		});
		on($("chatSend"), "click", () => sendChat($("chatInput") && $("chatInput").value));
		on($("chatInput"), "keydown", (e) => {
			if (e.key === "Enter") {
				e.preventDefault();
				sendChat(e.target.value);
			}
		});
		on($("chatQuick"), "click", (e) => {
			const c = e.target.closest("[data-quick]");
			if (c) sendChat(c.dataset.quick);
		});
		on($("crewChecks"), "click", async (e) => {
			const c = e.target.closest("[data-check]");
			const code = state.activeCaseCode;
			if (!c || !code || state.demo) return;
			const done = !c.classList.contains("is-on");
			c.classList.toggle("is-on", done);
			try {
				takeExtras((await setCrewCheck(fetcher, env.apiRoot, code, crewTokenFor(code), c.dataset.check, done)).extras);
			} catch (err) {
				c.classList.toggle("is-on", !done);
				toast(err && err.network ? "No signal — not saved" : "Not saved");
			}
		});
		function openHandover() {
			const p = Object.assign({}, state.lastPayload || {});
			const entry = caseBook.get(state.activeCaseCode) || {};
			const rows = atmistRows(Object.assign({}, p, {
				vitals: p.vitals || {},
				consciousness: p.consciousness
			}), entry.case_label || "", ageBandLabel(p.age));
			const dl = $("atmistList");
			if (dl) dl.innerHTML = rows.map((r) => "<div class=\"atmist-row\"><dt><b>" + r[0] + "</b><span>" + escapeHtml(r[1]) + "</span></dt><dd>" + escapeHtml(r[2]) + "</dd></div>").join("");
			openOverlay("handoverOverlay");
		}
		on($("handoverBtn"), "click", openHandover);
		on($("arrHandoverBtn"), "click", () => {
			closeOverlay("arrivingOverlay");
			openHandover();
		});
		on($("arrArrivedBtn"), "click", () => {
			closeOverlay("arrivingOverlay");
			const b = $("arrivedBtn");
			if (b) b.click();
		});
		const SIGNER_KEY = "goldenhour.app.signer";
		let signPad = null;
		function arrivedEntry() {
			const code = state.activeCaseCode;
			const entry = code ? caseBook.get(code) : null;
			return entry && entry.status === "ARRIVED" ? entry : null;
		}
		async function refreshClosed(code, force) {
			if (state.demo || !code || !crewTokenFor(code)) return null;
			const seen = state.closedRefreshAt || (state.closedRefreshAt = {});
			if (!force && seen[code] && Date.now() - seen[code] < 2e4) return null;
			seen[code] = Date.now();
			try {
				const body = await transport.status(code, crewTokenFor(code));
				const ex = body && body.extras;
				if (ex) {
					const extra = {};
					if (ex.outcome && ex.outcome.label) extra.outcome_label = ex.outcome.label;
					if (ex.handover_pdf) extra.handover_signed = true;
					if (Object.keys(extra).length) caseBook.setStatus(code, body.status || "ARRIVED", extra);
					if (code === state.activeCaseCode) takeExtras(ex);
				}
				return body;
			} catch (_) {
				return null;
			}
		}
		function paintHandover() {
			const box = $("arrivedExtras");
			if (!box) return;
			const entry = arrivedEntry();
			const show = !!entry && !state.demo;
			box.hidden = !show;
			if (!show) return;
			const x = state.extras || {};
			const sg = x.signatures || {};
			const o = x.outcome;
			const ol = $("outcomeLine");
			if (ol) {
				ol.hidden = !o;
				ol.textContent = o ? "ER outcome: " + o.label : "";
			}
			const sl = $("signLine");
			if (sl) sl.textContent = sg.crew && sg.er ? "Handover signed by " + sg.crew.name + " and " + sg.er.name + " (ER)." : sg.crew ? "You signed as " + sg.crew.name + ". Waiting for the ER to sign." : sg.er ? sg.er.name + " (ER) has signed. Add your signature." : "Sign once the ER has taken the patient.";
			const sb = $("signHandoverBtn");
			if (sb) sb.hidden = !!sg.crew;
			const pb = $("handoverPdfBtn");
			if (pb) pb.hidden = !x.handover_pdf;
			const keep = {};
			if (o && o.label && entry.outcome_label !== o.label) keep.outcome_label = o.label;
			if (x.handover_pdf && !entry.handover_signed) keep.handover_signed = true;
			if (Object.keys(keep).length) caseBook.setStatus(entry.case_code, "ARRIVED", keep);
			if (!state.extras || !x.handover_pdf || !o) refreshClosed(entry.case_code);
		}
		function readSigner() {
			try {
				return JSON.parse(storage.getItem(SIGNER_KEY) || "null") || {};
			} catch (_) {
				return {};
			}
		}
		function openSignSheet() {
			if (!arrivedEntry()) return;
			const crew = auth && auth.ambulance && auth.ambulance.crew || [];
			const last = readSigner();
			const box = $("signCrew");
			if (box) {
				box.innerHTML = crew.map((c, i) => "<button type=\"button\" class=\"chip\" data-crew=\"" + i + "\">" + escapeHtml(c.name) + (c.role ? " · " + escapeHtml(c.role) : "") + "</button>").join("");
				box.hidden = !crew.length;
			}
			if ($("signName")) $("signName").value = last.name || crew[0] && crew[0].name || "";
			if ($("signRole")) $("signRole").value = last.role || crew[0] && crew[0].role || "";
			if ($("signStatus")) $("signStatus").textContent = "";
			openOverlay("signOverlay");
			const canvas = $("signPad");
			if (canvas && !signPad) signPad = makeSignPad(canvas);
			if (signPad) signPad.clear();
		}
		function makeSignPad(canvas) {
			const ctx = canvas.getContext && canvas.getContext("2d");
			if (!ctx) return null;
			let drawing = false, last = null, inked = false;
			const reset = () => {
				ctx.fillStyle = "#ffffff";
				ctx.fillRect(0, 0, canvas.width, canvas.height);
				ctx.strokeStyle = "#0f1934";
				ctx.lineWidth = 3;
				ctx.lineCap = "round";
				ctx.lineJoin = "round";
				inked = false;
				canvas.classList.remove("is-inked");
			};
			const pt = (e) => {
				const r = canvas.getBoundingClientRect();
				return {
					x: (e.clientX - r.left) * canvas.width / r.width,
					y: (e.clientY - r.top) * canvas.height / r.height
				};
			};
			canvas.addEventListener("pointerdown", (e) => {
				drawing = true;
				last = pt(e);
				const st = $("signStatus");
				if (st) st.textContent = "";
				if (canvas.setPointerCapture) try {
					canvas.setPointerCapture(e.pointerId);
				} catch (_) {}
				e.preventDefault();
			});
			canvas.addEventListener("pointermove", (e) => {
				if (!drawing) return;
				const p = pt(e);
				ctx.beginPath();
				ctx.moveTo(last.x, last.y);
				ctx.lineTo(p.x, p.y);
				ctx.stroke();
				last = p;
				if (!inked) {
					inked = true;
					canvas.classList.add("is-inked");
				}
				e.preventDefault();
			});
			[
				"pointerup",
				"pointercancel",
				"pointerleave"
			].forEach((ev) => canvas.addEventListener(ev, () => {
				drawing = false;
			}));
			canvas.style.touchAction = "none";
			reset();
			return {
				clear: reset,
				empty: () => !inked,
				toDataURL: () => canvas.toDataURL("image/png")
			};
		}
		on($("signHandoverBtn"), "click", openSignSheet);
		on($("signClearBtn"), "click", () => {
			if (signPad) signPad.clear();
		});
		on($("signCrew"), "click", (e) => {
			const b = e.target.closest("[data-crew]");
			if (!b) return;
			const c = (auth && auth.ambulance && auth.ambulance.crew || [])[Number(b.dataset.crew)];
			if (!c) return;
			if ($("signName")) $("signName").value = c.name || "";
			if ($("signRole")) $("signRole").value = c.role || "";
		});
		on($("signSaveBtn"), "click", async () => {
			const entry = arrivedEntry();
			const st = $("signStatus");
			if (!entry) {
				closeOverlay("signOverlay");
				return;
			}
			const name = ($("signName") && $("signName").value || "").trim();
			const role = ($("signRole") && $("signRole").value || "").trim();
			if (name.length < 2) {
				if (st) st.textContent = "Type the name of the person signing.";
				return;
			}
			if (!signPad || signPad.empty()) {
				if (st) st.textContent = "Sign in the box first.";
				return;
			}
			const btn = $("signSaveBtn");
			if (btn) btn.disabled = true;
			if (st) st.textContent = "Saving…";
			try {
				const body = await signHandover(fetcher, env.apiRoot, entry.case_code, crewTokenFor(entry.case_code), {
					name,
					role,
					signature: signPad.toDataURL()
				});
				try {
					storage.setItem(SIGNER_KEY, JSON.stringify({
						name,
						role
					}));
				} catch (_) {}
				if (body.extras) takeExtras(body.extras);
				if (body.extras && body.extras.handover_pdf) caseBook.setStatus(entry.case_code, "ARRIVED", { handover_signed: true });
				closeOverlay("signOverlay");
				toast(body.extras && body.extras.handover_pdf ? "Signed — the handover PDF is ready" : "Signed — waiting for the ER");
				renderHome();
			} catch (e) {
				if (st) st.textContent = e && e.network ? "No signal — not signed. Try again." : e && e.message || "Not signed.";
			} finally {
				if (btn) btn.disabled = false;
			}
		});
		on($("handoverPdfBtn"), "click", async () => {
			const entry = arrivedEntry();
			if (!entry) return;
			const tab = !isCapacitorRuntime(win) && win.open ? win.open("", "_blank") : null;
			try {
				const body = await handoverPdfLink(fetcher, env.apiRoot, entry.case_code, crewTokenFor(entry.case_code));
				const url = env.apiRoot + body.path;
				if (tab) {
					tab.location.href = url;
					return;
				}
				const a = doc.createElement("a");
				a.href = url;
				a.target = "_blank";
				a.rel = "noopener";
				doc.body.appendChild(a);
				a.click();
				a.remove();
			} catch (e) {
				if (tab) tab.close();
				toast(e && e.network ? "No signal — try again" : e && e.message || "The PDF could not be opened");
			}
		});
		function paintFamily() {
			const a = $("familyBtn");
			if (!a) return;
			const cur = caseBook.current() || {};
			const phone = cur.family_phone;
			const h = nav.data && nav.data.hospital;
			const href = phone && h ? smsHref(phone, familySms(h, cur.case_code)) : null;
			a.hidden = !href;
			if (href) a.setAttribute("href", href);
		}
		function maybeArriving(d, here) {
			const code = nav.code;
			if (!code || nav.mode !== "case" || state.arrivingShown[code] || !here || !d.hospital || d.hospital.lat == null) return;
			const m = metres(here, d.hospital);
			if (m == null || m > 300) return;
			state.arrivingShown[code] = true;
			const title = $("arrTitle");
			if (title) title.textContent = d.hospital.name || "the hospital";
			paintArriving();
			openOverlay("arrivingOverlay");
			if (win.navigator && win.navigator.vibrate) try {
				win.navigator.vibrate([
					300,
					100,
					300
				]);
			} catch (_) {}
		}
		function paintArriving() {
			const x = state.extras || {};
			const setT = (id, v) => {
				const el = $(id);
				if (el) el.textContent = v;
			};
			setT("arrBay", x.bay || "ER entrance");
			setT("arrTeams", (x.teams || []).length ? "Waiting: " + x.teams.map((t) => t.label).join(" · ") : "");
			const PREPL = {
				resus: "Resus bay",
				ct: "CT warned",
				blood: "Blood",
				cath: "Cath lab",
				ventilator: "Ventilator",
				theatre: "Theatre",
				specialist: "Specialist"
			};
			const prep = Object.keys(x.prep || {}).map((k) => PREPL[k] || k);
			setT("arrPrep", prep.length ? "Ready: " + prep.join(" · ") : "");
		}
		function speechLang() {
			return (doc.documentElement.lang || "").indexOf("kn") === 0 ? "kn-IN" : "en-IN";
		}
		async function listen() {
			if (isCapacitorRuntime(win)) {
				const avail = await SpeechRecognition.available().catch(() => ({ available: false }));
				if (!avail || !avail.available) throw new Error("Voice input is not available on this phone.");
				const perm = await SpeechRecognition.requestPermissions().catch(() => null);
				if (perm && perm.speechRecognition && perm.speechRecognition !== "granted") throw new Error("Allow the microphone for GoldenHour in Settings.");
				const r = await SpeechRecognition.start({
					language: speechLang(),
					maxResults: 1,
					prompt: "Speak now",
					partialResults: false,
					popup: true
				});
				return r && r.matches && r.matches[0] || "";
			}
			const Rec = win.SpeechRecognition || win.webkitSpeechRecognition;
			if (!Rec) throw new Error("Voice input is not available here — use the keyboard microphone.");
			return new Promise((resolve, reject) => {
				const rec = new Rec();
				rec.lang = speechLang();
				rec.maxAlternatives = 1;
				rec.interimResults = false;
				rec.onresult = (e) => resolve(e.results[0] && e.results[0][0] && e.results[0][0].transcript || "");
				rec.onerror = (e) => reject(/* @__PURE__ */ new Error(e && e.error === "not-allowed" ? "Allow the microphone to use voice input." : "Did not catch that — try again."));
				rec.start();
			});
		}
		on(doc, "click", async (e) => {
			const b = e.target.closest && e.target.closest("[data-mic]");
			if (!b) return;
			e.preventDefault();
			const target = b.getAttribute("data-mic");
			b.classList.add("is-listening");
			try {
				const said = String(await listen()).trim();
				if (!said) {
					toast("Did not catch that — try again");
					return;
				}
				if (target === "vitals") {
					const v = parseSpokenVitals(said);
					const map = {
						systolic_bp: "systolicBp",
						diastolic_bp: "diastolicBp",
						heart_rate: "heartRate",
						resp_rate: "respRate",
						spo2: "spo2",
						glucose: "glucose"
					};
					const keys = Object.keys(v);
					keys.forEach((k) => {
						const el = $(map[k]);
						if (el) {
							el.value = String(v[k]);
							el.dispatchEvent(new win.Event("input", { bubbles: true }));
						}
					});
					toast(keys.length ? "Filled: " + keys.length + " vital" + (keys.length === 1 ? "" : "s") : "Heard \"" + said + "\" — no vitals recognised");
				} else {
					const el = $(target);
					if (!el) return;
					el.value = (el.value ? el.value.replace(/\s+$/, "") + " " : "") + said;
					el.dispatchEvent(new win.Event("input", { bubbles: true }));
				}
			} catch (err) {
				toast(err && err.message || "Voice input failed");
			} finally {
				b.classList.remove("is-listening");
			}
		});
		const ble = {
			link: null,
			last: {},
			sentAt: 0,
			sent: {},
			timer: null
		};
		const BLE_FIELDS = {
			systolic_bp: "systolicBp",
			diastolic_bp: "diastolicBp",
			heart_rate: "heartRate",
			spo2: "spo2"
		};
		const BLE_SEND_MS = 6e4;
		function paintBle(text) {
			const on = !!ble.link;
			const line = $("bleLine");
			if (line) {
				line.hidden = !text;
				line.textContent = text || "";
				line.classList.toggle("is-live", on);
			}
			const btn = $("bleBtn");
			if (btn) {
				btn.classList.toggle("is-on", on);
				const sp = btn.querySelector("span");
				if (sp) sp.textContent = on ? "Disconnect" : "Monitor";
			}
			paintBleTrip();
		}
		function readingText(r) {
			const bits = [];
			if (r.heart_rate != null) bits.push("HR " + r.heart_rate);
			if (r.spo2 != null) bits.push("SpO₂ " + r.spo2 + "%");
			if (r.systolic_bp != null) bits.push("BP " + r.systolic_bp + "/" + (r.diastolic_bp != null ? r.diastolic_bp : "—"));
			if (r.temperature_c != null) bits.push(r.temperature_c + " °C");
			return bits.join(" · ");
		}
		function paintBleTrip() {
			const el = $("bleTripLine");
			if (!el) return;
			const active = state.activeCaseCode ? caseBook.get(state.activeCaseCode) : null;
			const live = !!ble.link && active && active.status === "ACCEPTED";
			el.hidden = !live;
			if (live) el.textContent = "Live from " + ble.link.name + ": " + (readingText(ble.last) || "waiting for a reading") + (ble.sentAt ? " · ER updated " + new Date(ble.sentAt).toLocaleTimeString([], {
				hour: "2-digit",
				minute: "2-digit"
			}) : "");
		}
		function bleChanged(a, b) {
			const d = (k, n) => a[k] != null && (b[k] == null || Math.abs(a[k] - b[k]) >= n);
			return d("heart_rate", 5) || d("spo2", 2) || d("systolic_bp", 10) || d("diastolic_bp", 8);
		}
		function maybeSendLiveVitals() {
			const code = state.activeCaseCode;
			const active = code ? caseBook.get(code) : null;
			if (!ble.link || !active || active.status !== "ACCEPTED" || state.demo) return;
			if (!socket || !socket.connected) return;
			if (Date.now() - ble.sentAt < BLE_SEND_MS || !bleChanged(ble.last, ble.sent)) return;
			const vitals = {};
			Object.keys(BLE_FIELDS).forEach((k) => {
				if (ble.last[k] != null) vitals[k] = ble.last[k];
			});
			if (!Object.keys(vitals).length) return;
			ble.sentAt = Date.now();
			socket.emit("patient:update", {
				case_code: code,
				crew_token: crewTokenFor(code),
				patient: { vitals }
			}, (body) => {
				if (body && body.success) {
					ble.sent = Object.assign({}, ble.last);
					applyLocalPatch({ vitals });
				}
				paintBleTrip();
			});
		}
		function onBleReading(r) {
			Object.assign(ble.last, r);
			Object.keys(BLE_FIELDS).forEach((k) => {
				if (r[k] == null) return;
				const el = $(BLE_FIELDS[k]);
				if (!el) return;
				el.value = String(r[k]);
				el.dispatchEvent(new win.Event("input", { bubbles: true }));
			});
			paintBle("Live from " + (ble.link ? ble.link.name : "monitor") + ": " + readingText(ble.last));
			maybeSendLiveVitals();
		}
		async function toggleMonitor() {
			if (ble.link) {
				const l = ble.link;
				ble.link = null;
				clearInterval(ble.timer);
				ble.timer = null;
				try {
					await l.disconnect();
				} catch (_) {}
				ble.last = {};
				paintBle("");
				toast("Monitor disconnected");
				return;
			}
			paintBle("Looking for a monitor…");
			try {
				ble.link = await connectMonitor(BleClient, onBleReading, (s) => {
					if (s.state === "connecting") paintBle("Connecting to " + s.name + "…");
					if (s.state === "disconnected" && ble.link) {
						ble.link = null;
						clearInterval(ble.timer);
						ble.timer = null;
						paintBle("Monitor disconnected — tap Monitor to reconnect.");
						toast("Monitor disconnected");
					}
				});
				ble.sent = {};
				ble.sentAt = 0;
				ble.timer = setInterval(maybeSendLiveVitals, 15e3);
				paintBle("Connected to " + ble.link.name + " — reading " + ble.link.reads.join(", ") + ".");
				toast("Monitor connected");
			} catch (e) {
				ble.link = null;
				paintBle(e && e.message || "Could not connect to the monitor.");
			}
		}
		on($("bleBtn"), "click", toggleMonitor);
		const corridor = {
			url: null,
			text: null
		};
		function publicBase() {
			return String(env.apiRoot || "").replace(/\/api\/v1\/?$/, "") || win.location && win.location.origin || "";
		}
		async function openCorridor() {
			const code = state.activeCaseCode;
			if (state.demo) {
				toast("Demo mode — no corridor link");
				return;
			}
			if (!code) return;
			const st = $("corStatus"), list = $("corContacts"), sms = $("corSmsBtn");
			if (st) st.textContent = "Making the link…";
			if (list) list.innerHTML = "";
			if (sms) sms.hidden = true;
			openOverlay("corridorOverlay");
			try {
				const b = await requestCorridor(fetcher, env.apiRoot, code, crewTokenFor(code));
				corridor.url = publicBase() + b.path;
				corridor.text = b.message + corridor.url;
				const phones = (b.contacts || []).map((c) => String(c.phone).replace(/[^\d+]/g, "")).filter(Boolean);
				if (list) list.innerHTML = (b.contacts || []).map((c) => "<li><b>" + escapeHtml(c.name) + "</b><span>" + escapeHtml(c.phone) + (c.area ? " · " + escapeHtml(c.area) : "") + "</span></li>").join("");
				if (sms) {
					sms.hidden = !phones.length;
					sms.setAttribute("href", "sms:" + phones.join(",") + "?body=" + encodeURIComponent(corridor.text));
				}
				if (st) st.textContent = phones.length ? "Tap “Text traffic control”, then Send. The link works for " + (b.link_hours || 6) + " hours." : "No traffic-control contact is set for this area — share the link with the control room yourself. (Your administrator can add contacts.)";
			} catch (e) {
				if (st) st.textContent = e && e.network ? "No signal — try again." : e && e.message || "The link could not be made.";
			}
		}
		on($("corridorBtn"), "click", openCorridor);
		const vcall = {
			ctl: null,
			code: null,
			clock: null
		};
		function appCall(code) {
			vcall.code = code;
			vcall.ctl = createCall({
				role: "crew",
				caseCode: code,
				send: (type, data, callId) => {
					if (socket) socket.emit("call:signal", {
						case_code: code,
						crew_token: crewTokenFor(code),
						call_id: callId,
						type,
						data
					});
				},
				ice: () => fetchIce(fetcher, env.apiRoot, code, crewTokenFor(code)),
				media: (c) => win.navigator.mediaDevices && win.navigator.mediaDevices.getUserMedia ? win.navigator.mediaDevices.getUserMedia(c) : Promise.reject(/* @__PURE__ */ new Error("no media")),
				Peer: win.RTCPeerConnection,
				onLocal: (s) => {
					const v = $("callLocal");
					if (v) {
						v.srcObject = s;
						v.hidden = !(s && s.getVideoTracks().length);
					}
				},
				onRemote: (s) => {
					const v = $("callRemote");
					if (v && s) {
						v.srcObject = s;
						if (v.play) v.play().catch(() => {});
					}
				},
				onState: (st, info) => paintAppCall(st, info)
			});
			return vcall.ctl;
		}
		function paintAppCall(st, info) {
			const scr = $("callScreen");
			if (!scr) return;
			const entry = vcall.code ? caseBook.get(vcall.code) : null;
			const who = entry && entry.accepted_by || info && info.hospital || "The ER";
			const set = (id, v) => {
				const el = $(id);
				if (el) el.textContent = v;
			};
			const show = (id, on) => {
				const el = $(id);
				if (el) el.hidden = !on;
			};
			scr.hidden = false;
			scr.dataset.state = st;
			set("callTitle", who);
			show("callAccept", st === "ringing");
			show("callDecline", st === "ringing");
			show("callMute", st === "connecting" || st === "connected");
			show("callFlip", st === "connected");
			show("callEnd", st === "calling" || st === "connecting" || st === "connected");
			clearInterval(vcall.clock);
			if (st === "ringing") {
				set("callStatus", "is video-calling you");
				if (win.navigator && win.navigator.vibrate) try {
					win.navigator.vibrate([
						400,
						200,
						400,
						200,
						400
					]);
				} catch (_) {}
				notifyIfAway(who + " is video-calling", "Open GoldenHour to answer.");
			}
			if (st === "calling") set("callStatus", "Calling the ER…");
			if (st === "connecting") set("callStatus", "Connecting…");
			if (st === "connected") {
				const tick = () => {
					const s = vcall.ctl ? vcall.ctl.seconds() : 0;
					set("callStatus", "Live · " + Math.floor(s / 60) + ":" + ("0" + s % 60).slice(-2));
				};
				tick();
				vcall.clock = setInterval(tick, 1e3);
			}
			if (st === "ended") {
				set("callStatus", {
					"no-answer": "No answer from the ER.",
					declined: "The ER declined.",
					busy: "The ER is on another call.",
					failed: "The call could not connect — check the signal.",
					"remote-hangup": "The ER hung up.",
					missed: "Missed call from the ER.",
					"answered-elsewhere": "Call ended."
				}[info && info.reason] || "Call ended.");
				setTimeout(() => {
					if (vcall.ctl && vcall.ctl.state === "ended") {
						scr.hidden = true;
						vcall.ctl = null;
						vcall.code = null;
						["callRemote", "callLocal"].forEach((id) => {
							const v = $(id);
							if (v) v.srcObject = null;
						});
					}
				}, 2200);
			}
		}
		function onAppCallSignal(msg) {
			if (!msg || msg.case_code !== state.activeCaseCode) return;
			if (msg.type === "invite") {
				if (vcall.ctl && vcall.ctl.state !== "ended" && vcall.ctl.state !== "idle") {
					if (socket) socket.emit("call:signal", {
						case_code: msg.case_code,
						crew_token: crewTokenFor(msg.case_code),
						call_id: msg.call_id,
						type: "busy",
						data: {}
					});
					return;
				}
				appCall(msg.case_code).handle(msg);
				return;
			}
			if (vcall.ctl && msg.case_code === vcall.code) vcall.ctl.handle(msg);
		}
		on($("videoBtn"), "click", () => {
			const code = state.activeCaseCode;
			if (state.demo) {
				toast("Demo mode — no ER to call");
				return;
			}
			if (!code || !socket || !socket.connected) {
				toast("Not connected — try again in a moment");
				return;
			}
			if (!win.RTCPeerConnection) {
				toast("This phone cannot make video calls");
				return;
			}
			if (vcall.ctl && vcall.ctl.state !== "ended") return;
			appCall(code).start();
		});
		on($("callAccept"), "click", () => {
			if (vcall.ctl) vcall.ctl.accept();
		});
		on($("callDecline"), "click", () => {
			if (vcall.ctl) vcall.ctl.decline();
		});
		on($("callEnd"), "click", () => {
			if (vcall.ctl) vcall.ctl.hangup();
		});
		on($("callMute"), "click", (e) => {
			if (!vcall.ctl) return;
			const m = vcall.ctl.toggleMute();
			const b = e.currentTarget;
			b.classList.toggle("is-on", m);
			const sp = b.querySelector("span");
			if (sp) sp.textContent = m ? "Unmute" : "Mute";
		});
		on($("callFlip"), "click", () => {
			if (vcall.ctl) vcall.ctl.switchCamera();
		});
		on($("corShareBtn"), "click", async () => {
			if (!corridor.url) return;
			try {
				if (win.navigator && win.navigator.share) {
					await win.navigator.share({
						title: "Green corridor",
						text: corridor.text
					});
					return;
				}
			} catch (_) {
				return;
			}
			win.location.href = "sms:?body=" + encodeURIComponent(corridor.text);
		});
		on($("corCopyBtn"), "click", async () => {
			if (!corridor.url) return;
			try {
				await win.navigator.clipboard.writeText(corridor.text);
				toast("Link copied");
			} catch (_) {
				toast(corridor.url);
			}
		});
		on($("tripRecenter"), "click", () => {
			nav.userAt = 0;
			const here = hereFor(nav.data);
			if (nav.map && here) try {
				nav.map.setView([here.lat, here.lng], 16, { animate: true });
			} catch (_) {}
		});
		function beginCase(code) {
			stopNav();
			stopSharingPosition();
			if (socket) {
				try {
					socket.disconnect();
				} catch (_) {}
				socket = null;
			}
			paintTransfer(null);
			lastTransferAt = null;
			const banner = $("arrivedBanner");
			if (banner) banner.hidden = true;
			caseBook.all().forEach((c) => {
				if (c.fallback_active) caseBook.setStatus(c.case_code, c.status, { fallback_active: false });
			});
			closeOverlay("fallbackOverlay");
			fallbackData = null;
			state.lastFix = null;
			state.extras = null;
			state.chatSeen = 0;
			state.deteriorationSeen = null;
			paintExtras();
		}
		const fallbackAsked = {};
		let fallbackData = null;
		function hereNow() {
			if (state.lastFix) return state.lastFix;
			const l = state.location;
			return l && l.lat != null && l.lng != null ? {
				lat: l.lat,
				lng: l.lng
			} : null;
		}
		function fallbackNavData(body) {
			const h = body && body.hospital;
			return {
				hospital: h ? {
					name: h.name,
					phone: h.phone,
					lat: h.lat,
					lng: h.lng,
					source: "directory"
				} : null,
				route: body ? body.route : null,
				from: body ? body.from : null,
				live: null,
				navigate_url: body ? body.navigate_url : null
			};
		}
		function fallbackMeta(h) {
			const bits = [];
			if (h.drive_minutes != null) bits.push("about " + h.drive_minutes + " min by road");
			bits.push((h.road_km != null ? h.road_km : Number(h.distance_km).toFixed(1)) + " km");
			if (h.district) bits.push(h.district);
			return bits.join(" · ");
		}
		function paintFallback(body, status, phase, message) {
			const setT = (id, v) => {
				const el = $(id);
				if (el) el.textContent = v;
			};
			const show = (id, on) => {
				const el = $(id);
				if (el) el.hidden = !on;
			};
			const notified = Number(status && status.hospitals_notified) || 0;
			if (status && status.status === "REJECTED") {
				setT("fbTitle", "No hospital accepted");
				setT("fbSub", "Every hospital you alerted declined this case.");
			} else if (notified === 0) {
				setT("fbTitle", "No GoldenHour hospital in range");
				setT("fbSub", "No hospital on GoldenHour was inside your radius.");
			} else {
				setT("fbTitle", "No hospital answered in time");
				setT("fbSub", "None of the " + notified + " hospitals you alerted accepted before the alert ran out.");
			}
			const h = body && body.hospital;
			show("fbBest", !!h);
			show("fbGoBtn", !!h);
			show("fbMapsBtn", !!h);
			show("fbCallBtn", !!(h && h.phone));
			show("fbRetryBtn", phase === "error");
			const empty = $("fbEmpty");
			if (empty) {
				empty.hidden = !!h;
				empty.textContent = phase === "loading" ? "Finding the nearest government hospital…" : phase === "error" ? message || "Could not find a hospital. Check the signal and try again." : body && body.message || "No government emergency hospital found nearby. Call 108 control for a destination.";
			}
			if (h) {
				setT("fbName", h.name);
				setT("fbMeta", fallbackMeta(h));
				const maps = $("fbMapsBtn");
				if (maps) maps.setAttribute("href", mapsUrl(h.lat, h.lng));
				const call = $("fbCallBtn");
				if (call && h.phone) call.setAttribute("href", "tel:" + String(h.phone).split(/[,/]/)[0].replace(/[^\d+]/g, ""));
			}
			const alts = $("fbAlts");
			const list = body && body.alternatives || [];
			if (alts) {
				alts.hidden = !list.length;
				alts.innerHTML = list.length ? "<span class=\"fb-alts-head\">Other government hospitals</span>" + list.map((a, i) => "<div class=\"fb-alt\"><span><b>" + escapeHtml(a.name) + "</b><small>" + escapeHtml(fallbackMeta(a)) + "</small></span><button type=\"button\" class=\"btn-secondary btn-sm\" data-fb-alt=\"" + i + "\">Go here</button></div>").join("") : "";
			}
			const declined = body ? Number(body.declined) || 0 : 0;
			setT("fbNote", declined ? "The " + declined + " hospital" + (declined === 1 ? "" : "s") + " that declined " + (declined === 1 ? "is" : "are") + " not shown." : "Hospitals already alerted are not shown.");
		}
		async function offerFallback(code, status) {
			const entry = caseBook.get(code);
			if (state.demo || !code || fallbackAsked[code] || entry && (entry.fallback_active || entry.fallback_reached_at)) return;
			fallbackAsked[code] = status;
			paintFallback(null, status, "loading");
			closeOverlay("successOverlay");
			openOverlay("fallbackOverlay");
			if (win.navigator && win.navigator.vibrate) try {
				win.navigator.vibrate([
					300,
					120,
					300
				]);
			} catch (_) {}
			try {
				const body = await fetchFallback(fetcher, env.apiRoot, code, crewTokenFor(code), hereNow(), null);
				if (state.activeCaseCode !== code) return;
				fallbackData = {
					code,
					body
				};
				paintFallback(body, status);
			} catch (e) {
				paintFallback(null, status, "error", e && e.network ? "No signal — could not look up a hospital. Try again in a moment." : e && e.message);
			}
		}
		on($("fbRetryBtn"), "click", () => {
			const code = state.activeCaseCode;
			const status = fallbackAsked[code];
			if (!code || !status) return;
			fallbackAsked[code] = null;
			offerFallback(code, status);
		});
		function startFallbackTrip(h) {
			const code = fallbackData && fallbackData.code;
			const entry = code && caseBook.get(code);
			if (!entry || !h) return;
			caseBook.setStatus(code, entry.status, {
				fallback_active: true,
				fallback: {
					hospital_id: h.hospital_id,
					name: h.name,
					phone: h.phone || null,
					lat: h.lat,
					lng: h.lng,
					distance_km: h.distance_km,
					drive_minutes: h.drive_minutes,
					district: h.district || null
				}
			});
			closeOverlay("fallbackOverlay");
			const seed = fallbackData.body && fallbackData.body.hospital && fallbackData.body.hospital.hospital_id === h.hospital_id ? fallbackData.body : null;
			startFallbackNav(code, caseBook.get(code).fallback, seed);
			syncTrip();
			renderHome();
			toast("Directions to " + h.name);
		}
		on($("fbGoBtn"), "click", () => startFallbackTrip(fallbackData && fallbackData.body && fallbackData.body.hospital));
		on($("fbAlts"), "click", (e) => {
			const b = e.target.closest("[data-fb-alt]");
			if (!b || !fallbackData) return;
			startFallbackTrip((fallbackData.body.alternatives || [])[Number(b.getAttribute("data-fb-alt"))]);
		});
		on($("fallbackAltBtn"), "click", () => {
			const cur = caseBook.current();
			if (!cur || !cur.fallback_active) return;
			if (!fallbackData || fallbackData.code !== cur.case_code) {
				fallbackData = {
					code: cur.case_code,
					body: {
						hospital: null,
						alternatives: []
					}
				};
				paintFallback(null, {
					status: cur.status,
					hospitals_notified: 1
				}, "loading");
				openOverlay("fallbackOverlay");
				fetchFallback(fetcher, env.apiRoot, cur.case_code, crewTokenFor(cur.case_code), hereNow(), null).then((body) => {
					fallbackData = {
						code: cur.case_code,
						body
					};
					paintFallback(body, {
						status: cur.status,
						hospitals_notified: 1
					});
				}).catch((e) => paintFallback(null, {
					status: cur.status,
					hospitals_notified: 1
				}, "error", e && e.message));
				return;
			}
			paintFallback(fallbackData.body, {
				status: cur.status,
				hospitals_notified: 1
			});
			openOverlay("fallbackOverlay");
		});
		function startFallbackNav(code, h, seedBody) {
			if (state.demo || !code || !h) return;
			stopNav(true);
			nav.code = code;
			nav.mode = "fallback";
			nav.hospitalId = h.hospital_id;
			nav.data = seedBody ? fallbackNavData(seedBody) : {
				hospital: {
					name: h.name,
					phone: h.phone,
					lat: h.lat,
					lng: h.lng,
					source: "directory"
				},
				route: null,
				from: hereNow(),
				live: null
			};
			const card = $("navCard");
			if (card) card.hidden = false;
			paintNav();
			if (!seedBody || !seedBody.route) refreshNav();
			nav.timer = setInterval(refreshNav, 15e3);
			startTripWatch();
		}
		function endFallbackTrip() {
			const cur = caseBook.current();
			if (!cur || !cur.fallback_active) return;
			caseBook.setStatus(cur.case_code, cur.status, {
				fallback_active: false,
				fallback_reached_at: (/* @__PURE__ */ new Date()).toISOString()
			});
			stopNav();
			syncTrip();
			renderHome();
			toast("Trip ended at " + (cur.fallback && cur.fallback.name || "the hospital"));
		}
		let tripWatch = null;
		function startTripWatch() {
			if (tripWatch != null || state.demo) return;
			const geo = win.navigator && win.navigator.geolocation;
			try {
				tripWatch = watchPosition({
					native: isCapacitorRuntime(win),
					plugin: Geolocation,
					geolocation: geo,
					onPosition: (pos) => {
						const c0 = pos && pos.coords;
						if (c0 && Number.isFinite(c0.latitude) && Number.isFinite(c0.longitude)) {
							state.lastFix = {
								lat: c0.latitude,
								lng: c0.longitude,
								accuracy: c0.accuracy,
								at: Date.now()
							};
							paintNavPosition();
						}
					},
					onError: () => {}
				});
			} catch (_) {
				tripWatch = null;
			}
		}
		function stopTripWatch() {
			if (tripWatch != null) {
				try {
					tripWatch();
				} catch (_) {}
				tripWatch = null;
			}
		}
		let divertReason = "condition";
		on($("divertBtn"), "click", () => {
			if (tripMode() !== "case") return;
			const st = $("divertStatus");
			if (st) st.textContent = "";
			openOverlay("divertOverlay");
		});
		on($("divertReasons"), "click", (e) => {
			const b = e.target.closest("[data-reason]");
			if (!b) return;
			divertReason = b.getAttribute("data-reason");
			pickIn("divertReasons", "data-reason", divertReason);
		});
		on($("divertSendBtn"), "click", async () => {
			const st = $("divertStatus");
			const cur = caseBook.current();
			const code = state.activeCaseCode || cur && cur.case_code;
			if (!code || tripMode() !== "case") {
				closeOverlay("divertOverlay");
				return;
			}
			const note = ($("divertNote") && $("divertNote").value || "").trim();
			if (divertReason === "other" && !note) {
				if (st) st.textContent = "Add a short note so the next hospital knows why.";
				return;
			}
			if (state.demo) {
				if (st) st.textContent = "Demo mode — nothing was sent.";
				return;
			}
			const name = cur && cur.accepted_by || "The hospital";
			if (win.confirm && !win.confirm(name + " will be told you are not coming, and the case goes to other hospitals nearby. Divert?")) return;
			const btn = $("divertSendBtn");
			if (btn) btn.disabled = true;
			if (st) st.textContent = "Sending…";
			try {
				const body = await sendDivert(fetcher, env.apiRoot, code, crewTokenFor(code), divertReason, note);
				closeOverlay("divertOverlay");
				if ($("divertNote")) $("divertNote").value = "";
				applyStatus(body);
				const n = (body.offered_to || []).length;
				const info = $("broadcastInfo");
				if (info) info.textContent = "Diverted. Offered to " + n + " hospital" + (n === 1 ? "" : "s") + " nearby.";
				openOverlay("successOverlay");
				toast("Diverting — waiting for another hospital");
			} catch (e) {
				if (st) st.textContent = e && e.network ? "No signal — not sent. " + name + " still expects you." : e && e.message || "The divert was refused.";
			} finally {
				if (btn) btn.disabled = false;
			}
		});
		function stopPolling() {
			if (pollTimer) {
				clearTimeout(pollTimer);
				pollTimer = null;
			}
			if (flushTimer) {
				clearInterval(flushTimer);
				flushTimer = null;
			}
			if (socket) {
				try {
					socket.disconnect();
				} catch (_) {}
				socket = null;
			}
			if (geoWatch != null) {
				try {
					geoWatch();
				} catch (_) {}
				geoWatch = null;
			}
		}
		function startPolling(caseCode) {
			if (pollTimer) {
				clearTimeout(pollTimer);
				pollTimer = null;
			}
			let stopped = false;
			const tick = async () => {
				if (stopped || caseCode !== state.activeCaseCode) return;
				try {
					const body = await transport.status(caseCode, crewTokenFor(caseCode));
					applyStatus(body);
					if (body.status === "ARRIVED" || body.status === "EXPIRED" || body.status === "REJECTED" || body.status === "CANCELLED") {
						stopped = true;
						return;
					}
				} catch (err) {
					if (err && err.status === 404 && caseCode === state.activeCaseCode) {
						stopped = true;
						caseBook.setStatus(caseCode, "CANCELLED", { fallback_active: false });
						stopSharingPosition();
						stopNav();
						syncTrip();
						renderHome();
						toast("This case is no longer on the server — the trip has ended");
						return;
					}
				}
				if (!stopped) pollTimer = setTimeout(tick, pollMs());
			};
			pollTimer = setTimeout(tick, pollMs());
		}
		function applyStatus(body) {
			if (!body) return;
			if (body.id && state.activeCaseCode && body.id !== state.activeCaseCode) return;
			if (body.extras) takeExtras(body.extras);
			const before = state.activeCaseCode ? (caseBook.get(state.activeCaseCode) || {}).status : null;
			updateStatusChip(body);
			if (state.activeCaseCode) {
				const extra = {};
				const acceptedBy = body.accepted_hospital && body.accepted_hospital.name || body.accepted_by;
				if (acceptedBy) extra.accepted_by = acceptedBy;
				if (body.live_eta_minutes != null) extra.eta_minutes = body.live_eta_minutes;
				if (body.eta_source) extra.eta_source = body.eta_source;
				if (body.status === "ARRIVED") extra.arrived_at = body.arrived_at || (/* @__PURE__ */ new Date()).toISOString();
				caseBook.setStatus(state.activeCaseCode, body.status, extra);
			}
			if (body.status === "ACCEPTED") {
				startSharingPosition(body);
				startNav(state.activeCaseCode);
			}
			if (body.status === "PENDING" && body.transfer) {
				stopSharingPosition();
				stopNav();
			}
			if ([
				"ARRIVED",
				"CANCELLED",
				"EXPIRED",
				"REJECTED"
			].includes(body.status)) {
				stopSharingPosition();
				if (nav.mode !== "fallback") stopNav();
			}
			if (body.status === "ACCEPTED") paintTracking(body);
			if (body.status === "ARRIVED") {
				const banner = $("arrivedBanner");
				if (banner) banner.hidden = false;
				stopSharingPosition();
			}
			renderHome();
			syncTrip();
			if (body.status === "PENDING" && body.transfer && before === "ACCEPTED") notifyIfAway("The hospital stepped back", "Waiting for another hospital to accept. Open GoldenHour.");
			if ((body.status === "REJECTED" || body.status === "EXPIRED") && before !== body.status) notifyIfAway("No hospital accepted", "Open GoldenHour for the nearest government hospital.");
			if (body.status === "ACCEPTED" && before !== "ACCEPTED") {
				const who = body.accepted_hospital && body.accepted_hospital.name || body.accepted_by || "A hospital";
				notifyIfAway(who + " accepted", "They are expecting you. Open GoldenHour for directions.");
				toast(who + " accepted — directions started");
				if (win.navigator && win.navigator.vibrate) try {
					win.navigator.vibrate([
						200,
						80,
						200
					]);
				} catch (_) {}
			}
			if ((body.status === "REJECTED" || body.status === "EXPIRED") && state.activeCaseCode) offerFallback(state.activeCaseCode, body);
		}
		function crewTokenFor(caseCode) {
			const entry = caseBook.get(caseCode);
			return entry && entry.crew_token || state.crewTokens[caseCode] || null;
		}
		function followCase(caseCode) {
			if (socket) {
				try {
					socket.disconnect();
				} catch (_) {}
				socket = null;
			}
			if (state.demo || !env.realtime || !win.io) return;
			try {
				socket = win.io(env.serverBase || void 0, { transports: ["websocket", "polling"] });
			} catch (_) {
				socket = null;
				return;
			}
			socket.on("connect", () => socket.emit("case:follow", {
				case_code: caseCode,
				crew_token: crewTokenFor(caseCode)
			}));
			socket.on("case:status", (body) => applyStatus(normaliseStatus(body)));
			socket.on("case:extras", (body) => {
				if (body && body.case_code === state.activeCaseCode) takeExtras(body.extras, true);
			});
			socket.on("case:position", (body) => paintTracking(body));
			socket.on("call:signal", (msg) => onAppCallSignal(msg));
			socket.on("disconnect", () => {
				const t = $("trackingText");
				if (t) t.textContent = "Disconnected — hospital is not receiving location updates";
			});
			socket.on("patient:updated", () => {
				const t = $("updateTicker");
				if (!t) return;
				t.textContent = "Patient details updated";
				setTimeout(() => {
					t.textContent = "";
				}, 2400);
			});
		}
		function normaliseStatus(body) {
			return body || {};
		}
		function startSharingPosition(body) {
			const tracking = $("activeTracking");
			if (tracking) tracking.hidden = false;
			if (state.demo || geoWatch != null) return;
			const geo = win.navigator && win.navigator.geolocation;
			const code = state.activeCaseCode;
			const text = $("trackingText");
			if (text) text.textContent = "Waiting for GPS…";
			let lastSent = 0, inFlight = false;
			const native = isCapacitorRuntime(win);
			const accepted = (caseBook.get(code) || {}).accepted_by;
			prepareNotifications(native);
			geoWatch = watchPosition({
				native,
				plugin: Geolocation,
				geolocation: geo,
				background: native ? BackgroundGeolocation : null,
				backgroundText: {
					title: "GoldenHour is sharing your location",
					message: (accepted ? accepted + " is" : "The hospital is") + " following the ambulance. Tap to open."
				},
				onMode: (m) => {
					state.trackingMode = m;
				},
				onPosition: (pos) => {
					if (state.activeCaseCode !== code || (caseBook.get(code) || {}).status !== "ACCEPTED") return;
					const c0 = pos && pos.coords;
					if (c0 && Number.isFinite(c0.latitude) && Number.isFinite(c0.longitude)) {
						state.lastFix = {
							lat: c0.latitude,
							lng: c0.longitude,
							accuracy: c0.accuracy,
							at: Date.now()
						};
						paintNavPosition();
					}
					const now = Date.now();
					if (inFlight || now - lastSent < 1e4) return;
					const checked = fixFromPosition(pos, now);
					if (!checked.ok) {
						if (text) text.textContent = describeShare(checked);
						return;
					}
					lastSent = now;
					inFlight = true;
					const away = native && win.document && win.document.visibilityState === "hidden";
					sharePosition({
						socket: away ? null : socket,
						fetch: away ? nativeFetch : win.fetch && win.fetch.bind(win),
						apiRoot: env.apiRoot,
						caseCode: code,
						crewToken: crewTokenFor(code),
						fix: checked.fix
					}).then((result) => {
						inFlight = false;
						if (state.activeCaseCode !== code || (caseBook.get(code) || {}).status !== "ACCEPTED") return;
						state.lastShare = result;
						if (text) text.textContent = describeShare(result);
					});
				},
				onError: (err) => {
					if (text) text.textContent = "GPS unavailable — allow location and notifications for GoldenHour, then tap Retry GPS";
				}
			});
		}
		on($("retryTrackingBtn"), "click", () => {
			if ((caseBook.get(state.activeCaseCode) || {}).status !== "ACCEPTED") return;
			stopSharingPosition();
			startSharingPosition({});
		});
		function stopSharingPosition() {
			const tracking = $("activeTracking");
			if (tracking) tracking.hidden = true;
			if (geoWatch != null) {
				try {
					geoWatch();
				} catch (_) {}
				geoWatch = null;
			}
		}
		function paintTracking(body) {
			const text = $("trackingText");
			const eta = $("activeEta");
			if (body && eta) {
				if (body.live_eta_minutes != null) eta.textContent = body.live_eta_minutes + " min";
				else if (body.est_eta_minutes != null) eta.textContent = "≈ " + body.est_eta_minutes + " min";
			}
			if (!text || !body) return;
			if (body.eta_source === "stale") {
				text.textContent = "Location is stale — hospital is waiting for a fresh GPS fix";
				if (eta) eta.textContent = "Unavailable";
				return;
			}
			if (!socket || !socket.connected) {
				text.textContent = state.lastShare && state.lastShare.success ? describeShare(state.lastShare) : "Disconnected — hospital is not receiving location updates";
				return;
			}
			if (!body.position_at && !body.at) return;
			text.textContent = ["stalled", "stationary"].includes(body.eta_source) ? "Not moving — tell the hospital if you are delayed" : (body.approximate ? "Sharing an approximate location (GPS is rough here)" : "Sharing location with the accepting hospital") + (body.live_eta_minutes != null ? " · " + body.live_eta_minutes + " min out" : body.est_eta_minutes != null ? " · about " + body.est_eta_minutes + " min out" : "");
		}
		const delayChoice = {
			reason: "traffic",
			minutes: 10
		};
		function pickIn(containerId, attr, value) {
			const c = $(containerId);
			if (!c) return;
			c.querySelectorAll("[" + attr + "]").forEach((b) => b.setAttribute("aria-checked", b.getAttribute(attr) === String(value) ? "true" : "false"));
		}
		on($("delayedBtn"), "click", () => {
			if (!state.activeCaseCode) {
				toast("No active case");
				return;
			}
			if ((caseBook.get(state.activeCaseCode) || {}).status !== "ACCEPTED") {
				toast("A delay can be reported once a hospital has accepted");
				return;
			}
			const st = $("delayStatus");
			if (st) st.textContent = "";
			openOverlay("delayOverlay");
		});
		on($("delayReasons"), "click", (e) => {
			const b = e.target.closest("[data-reason]");
			if (!b) return;
			delayChoice.reason = b.getAttribute("data-reason");
			pickIn("delayReasons", "data-reason", delayChoice.reason);
		});
		on($("delayMinutes"), "click", (e) => {
			const b = e.target.closest("[data-minutes]");
			if (!b) return;
			const v = b.getAttribute("data-minutes");
			delayChoice.minutes = v === "" ? null : Number(v);
			pickIn("delayMinutes", "data-minutes", v);
		});
		on($("delaySendBtn"), "click", () => {
			const st = $("delayStatus");
			if (state.demo) {
				if (st) st.textContent = "Demo mode — nothing was sent.";
				setTimeout(() => closeOverlay("delayOverlay"), 800);
				return;
			}
			if (!socket || !socket.connected) {
				if (st) st.textContent = "Not connected — the hospital has NOT been told. Call them if you can.";
				return;
			}
			const btn = $("delaySendBtn");
			if (btn) btn.disabled = true;
			if (st) st.textContent = "Sending…";
			let answered = false;
			const timer = setTimeout(() => {
				if (!answered && st) st.textContent = "No confirmation yet — the hospital may not have been told.";
				if (btn) btn.disabled = false;
			}, 6e3);
			socket.emit("ambulance:delayed", {
				case_code: state.activeCaseCode,
				crew_token: crewTokenFor(state.activeCaseCode),
				reason: delayChoice.reason,
				extra_minutes: delayChoice.minutes
			}, (ack) => {
				answered = true;
				clearTimeout(timer);
				if (btn) btn.disabled = false;
				if (ack && ack.success) {
					toast("The hospital has been told you are delayed");
					closeOverlay("delayOverlay");
				} else if (st) st.textContent = ack && ack.message || "The server did not accept the delay report.";
			});
		});
		let arrivalInFlight = false;
		on($("arrivedBtn"), "click", async () => {
			if (tripMode() === "fallback") {
				const fb = (caseBook.current() || {}).fallback || {};
				if (win.confirm && !win.confirm("Reached " + (fb.name || "the hospital") + "? This ends the trip.")) return;
				endFallbackTrip();
				return;
			}
			if (!state.activeCaseCode || arrivalInFlight) return;
			const entry = caseBook.get(state.activeCaseCode);
			if (entry && entry.status === "ARRIVED") {
				toast("Arrival is already recorded");
				return;
			}
			if (win.confirm && !win.confirm("Record arrival and close this case?")) return;
			arrivalInFlight = true;
			try {
				if (!state.demo) await recordArrival({
					socket,
					fetch: win.fetch && win.fetch.bind(win),
					apiRoot: env.apiRoot,
					caseCode: state.activeCaseCode,
					crewToken: crewTokenFor(state.activeCaseCode)
				});
				stopSharingPosition();
				caseBook.setStatus(state.activeCaseCode, "ARRIVED", { arrived_at: (/* @__PURE__ */ new Date()).toISOString() });
				updateStatusChip({
					status: "ARRIVED",
					accepted_by: (caseBook.get(state.activeCaseCode) || {}).accepted_by
				});
				const banner = $("arrivedBanner");
				if (banner) banner.hidden = false;
				toast("Arrival recorded");
				renderHome();
				syncTrip();
			} catch (err) {
				toast("Arrival could not be recorded — try again");
			} finally {
				arrivalInFlight = false;
			}
		});
		on($("editPatientBtn"), "click", () => {
			if (!state.activeCaseCode) {
				toast("No active case to update");
				return;
			}
			const p = state.lastPayload || {};
			const v = p.vitals || {};
			const setVal = (id, value) => {
				const el = $(id);
				if (el) el.value = value == null ? "" : String(value);
			};
			paintAgeBands("editAgeChips", describeAgeBand(p.age).id);
			paintRadio("editGender", "data-value", p.gender || "U");
			paintRadio("editConsciousness", "data-value", p.consciousness);
			paintChipRow("editBloodRow", "data-blood", p.blood_group);
			setVal("editSys", v.systolic_bp);
			setVal("editDia", v.diastolic_bp);
			setVal("editHr", v.heart_rate);
			setVal("editRr", v.resp_rate);
			setVal("editSpo2", v.spo2);
			setVal("editGlc", v.glucose);
			setVal("editNotes", p.notes);
			const status = $("editStatus");
			if (status) status.textContent = "";
			openOverlay("editOverlay");
		});
		on($("editCancelBtn"), "click", () => closeOverlay("editOverlay"));
		on($("editAgeChips"), "click", (e) => {
			const b = e.target.closest(".band");
			if (b) paintAgeBands("editAgeChips", b.dataset.ageBand);
		});
		function paintRadio(containerId, attr, value) {
			const c = $(containerId);
			if (!c) return;
			c.querySelectorAll("[" + attr + "]").forEach((x) => {
				const isOn = value != null && x.getAttribute(attr) === String(value);
				x.classList.toggle("is-on", isOn);
				if (x.hasAttribute("role")) x.setAttribute("aria-checked", isOn ? "true" : "false");
			});
		}
		function paintChipRow(containerId, attr, value) {
			const c = $(containerId);
			if (!c) return;
			c.querySelectorAll("[" + attr + "]").forEach((x) => {
				x.classList.toggle("is-on", value != null && x.getAttribute(attr) === String(value));
			});
		}
		on($("editSaveBtn"), "click", () => {
			const status = $("editStatus");
			if (!state.activeCaseCode) {
				if (status) status.textContent = "No active case.";
				return;
			}
			const selected = (sel) => {
				const el = doc.querySelector(sel);
				return el ? el : null;
			};
			const genderEl = selected("#editGender .seg-btn.is-on");
			const bloodEl = selected("#editBloodRow .chip.is-on");
			const consciousEl = selected("#editConsciousness .level.is-on");
			const bandEl = selected("#editAgeChips .band.is-on");
			const band = bandEl ? ageBandById(bandEl.dataset.ageBand) : null;
			const patch = {
				age: band ? band.id === "unknown" ? null : describeAgeBand((state.lastPayload || {}).age).id === band.id ? (state.lastPayload || {}).age : band.value : void 0,
				gender: genderEl ? genderEl.dataset.value : void 0,
				blood_group: bloodEl ? bloodEl.dataset.blood : void 0,
				consciousness: consciousEl ? consciousEl.dataset.value : void 0,
				vitals: {
					systolic_bp: toNumberOrNull($("editSys").value),
					diastolic_bp: toNumberOrNull($("editDia").value),
					heart_rate: toNumberOrNull($("editHr").value),
					resp_rate: toNumberOrNull($("editRr").value),
					spo2: toNumberOrNull($("editSpo2").value),
					glucose: toNumberOrNull($("editGlc").value)
				},
				notes: toTextOrNull($("editNotes").value)
			};
			Object.keys(patch).forEach((k) => {
				if (patch[k] === void 0) delete patch[k];
			});
			if (state.demo) {
				applyLocalPatch(patch);
				if (status) status.textContent = "Saved on this device (demo mode).";
				setTimeout(() => closeOverlay("editOverlay"), 700);
				return;
			}
			if (!socket || !socket.connected) {
				if (status) status.textContent = "Not connected — the hospital has not seen this change. It will need resending.";
				return;
			}
			if (status) status.textContent = "Sending…";
			socket.emit("patient:update", {
				case_code: state.activeCaseCode,
				crew_token: crewTokenFor(state.activeCaseCode),
				patient: patch
			}, (body) => {
				if (body && body.success) {
					applyLocalPatch(patch);
					if (status) status.textContent = "Saved. The hospital has it.";
					setTimeout(() => closeOverlay("editOverlay"), 700);
				} else if (status) status.textContent = body && body.message || "The server refused this update.";
			});
		});
		function applyLocalPatch(patch) {
			if (!state.lastPayload) return;
			if ("age" in patch) state.lastPayload.age = patch.age;
			if ("gender" in patch) state.lastPayload.gender = patch.gender;
			if ("blood_group" in patch) state.lastPayload.blood_group = patch.blood_group;
			if ("consciousness" in patch) state.lastPayload.consciousness = patch.consciousness;
			if ("notes" in patch) state.lastPayload.notes = patch.notes;
			if (patch.vitals) state.lastPayload.vitals = Object.assign({}, state.lastPayload.vitals, patch.vitals);
			if (state.activeCaseCode) caseBook.record({
				case_code: state.activeCaseCode,
				age: state.lastPayload.age,
				gender: state.lastPayload.gender
			});
			renderHome();
		}
		function renderOutbox() {
			const pill = $("outboxPill");
			const text = $("outboxText");
			const list = $("outboxList");
			const count = outbox.count();
			if (pill) pill.hidden = count === 0;
			if (text) text.textContent = count + " case" + (count === 1 ? "" : "s") + " queued";
			if (list) {
				list.textContent = "";
				outbox.all().forEach((entry) => {
					const row = doc.createElement("div");
					row.className = "recent-row";
					const main = doc.createElement("div");
					main.className = "recent-main";
					const title = doc.createElement("span");
					title.className = "recent-title";
					title.textContent = "Queued case";
					const meta = doc.createElement("span");
					meta.className = "recent-meta";
					meta.textContent = describeWhen(entry.created_at) + (entry.attempts ? " · " + entry.attempts + " attempt" + (entry.attempts === 1 ? "" : "s") : "") + (entry.photos_dropped ? " · photos dropped to fit" : "");
					main.appendChild(title);
					main.appendChild(meta);
					const status = doc.createElement("span");
					status.className = "recent-status tone-caution";
					status.textContent = "Queued";
					row.appendChild(main);
					row.appendChild(status);
					list.appendChild(row);
				});
			}
			if (count === 0) {
				const o = $("outboxOverlay");
				if (o) o.hidden = true;
			}
		}
		async function flushOutbox() {
			if (outbox.isEmpty() || state.demo) return;
			const stale = outbox.stale();
			if (stale.length) {
				const info = $("outboxInfo");
				if (info) info.textContent = stale.length + " queued case" + (stale.length === 1 ? " has" : "s have") + " been waiting over 15 minutes. The patient may already be at a hospital — send or discard deliberately.";
				if ($("outboxOverlay")) $("outboxOverlay").hidden = false;
			}
			try {
				const result = await outbox.flush((payload, id) => transport.broadcast(payload, id));
				if (result.sent.length) {
					toast(result.sent.length + " queued case" + (result.sent.length === 1 ? "" : "s") + " sent");
					setNetPill("live");
					const last = result.sent[result.sent.length - 1];
					result.sent.forEach((x) => {
						if (x.entry && x.entry.id) caseBook.remove(x.entry.id);
					});
					beginCase(last.response.id);
					state.activeCaseCode = last.response.id;
					state.lastResponse = last.response;
					recordCase(last.response, last.entry.payload, "PENDING");
					startPolling(last.response.id);
					followCase(last.response.id);
					if (!(state.view === "new" && (state.selected.caseTypeId !== null || state.touched.age || state.touched.gender))) {
						if (state.view === "new") showView("home");
						closeOverlay("outboxOverlay");
						openSuccess(last.response, last.entry.payload);
					}
				}
			} catch (_) {}
			renderOutbox();
			renderHome();
		}
		function recordCase(res, payload, status) {
			if (res && res.id && state.caseFamilyPhone !== void 0) {
				const fp = state.caseFamilyPhone;
				state.caseFamilyPhone = void 0;
				setTimeout(() => {
					if (fp) caseBook.setStatus(res.id, (caseBook.get(res.id) || {}).status || status, { family_phone: fp });
				}, 0);
			}
			const type = state.caseTypes.find((t) => Number(t.id) === Number(payload.case_type_id));
			if (res.crew_token) state.crewTokens[res.id] = res.crew_token;
			caseBook.record(Object.assign({
				case_code: res.id,
				case_label: type ? type.short || type.label : "Case",
				age: payload.age,
				gender: payload.gender,
				status,
				eta_minutes: payload.eta_minutes
			}, res.crew_token ? { crew_token: res.crew_token } : {}));
			renderHome();
		}
		function renderHome() {
			const active = caseBook.current();
			const box = $("activeCaseBox");
			const quickActive = $("quickActiveSub");
			const quickRecent = $("quickRecentSub");
			const all = caseBook.all();
			if (quickRecent) quickRecent.textContent = all.length ? all.length + " case" + (all.length === 1 ? "" : "s") + " on this device." : "Nothing yet this shift.";
			if (!active) {
				if (box) box.hidden = true;
				if (quickActive) quickActive.textContent = "No case is running.";
			} else {
				if (box) box.hidden = false;
				if (quickActive) quickActive.textContent = active.case_label + " · " + (STATUS_TEXT[active.status] || active.status);
				const p = state.lastPayload || {};
				const v = p.vitals || {};
				const set = (id, value) => {
					const el = $(id);
					if (el) el.textContent = value === null || value === void 0 || value === "" ? "—" : String(value);
				};
				set("activeCaseCode", active.case_code);
				set("activePatientName", active.case_label);
				set("activeAgeBand", ageBandLabel(active.age));
				set("activeGenderLabel", {
					M: "Male",
					F: "Female",
					O: "Other",
					U: "Unknown"
				}[active.gender] || "Unknown");
				set("activeBlood", p.blood_group);
				set("activeCondition", p.consciousness);
				set("activeHr", v.heart_rate);
				set("activeBp", (v.systolic_bp || "—") + "/" + (v.diastolic_bp || "—"));
				set("activeSpo2", v.spo2);
				set("activeStatusText", STATUS_TEXT[active.status] || active.status);
				const navEta = nav.data && nav.code === active.case_code && $("navEta") ? $("navEta").textContent : "";
				set("activeEta", /\d/.test(navEta) ? navEta : active.eta_minutes != null ? active.eta_minutes + " min" : "— min");
				set("activeFacility", active.accepted_by || "Waiting for a hospital");
				const notes = $("activeNotes");
				if (notes) notes.textContent = p.notes || "No additional notes";
				const arrived = active.status === "ARRIVED";
				const accepted = active.status === "ACCEPTED";
				const arrivedBtn = $("arrivedBtn");
				if (arrivedBtn) {
					arrivedBtn.disabled = !accepted;
					arrivedBtn.hidden = arrived;
				}
				const banner = $("arrivedBanner");
				if (banner) banner.hidden = !arrived;
				[
					"editPatientBtn",
					"delayedBtn",
					"continueCaseBtn",
					"corridorBtn",
					"videoBtn"
				].forEach((id) => {
					const el = $(id);
					if (el) el.hidden = arrived;
				});
				[
					"editPatientBtn",
					"delayedBtn",
					"corridorBtn",
					"videoBtn"
				].forEach((id) => {
					const el = $(id);
					if (!el) return;
					el.disabled = !accepted;
					el.title = accepted ? "" : "Available once a hospital accepts this case";
				});
			}
			paintHandover();
			renderRecentInto("homeRecentList", 4);
			paintTrip();
			paintFallbackReopen();
			if (typeof paintBleTrip === "function") try {
				paintBleTrip();
			} catch (_) {}
		}
		function lostCase() {
			const c = caseBook.all()[0];
			if (!c || ["REJECTED", "EXPIRED"].indexOf(c.status) === -1 || c.fallback_active || c.fallback_reached_at) return null;
			return Date.now() - new Date(c.updated_at || c.created_at).getTime() < 72e5 ? c : null;
		}
		function paintFallbackReopen() {
			const b = $("fallbackReopen");
			if (!b) return;
			const c = state.demo ? null : lostCase();
			b.hidden = !c;
			if (c) {
				const t = $("fallbackReopenText");
				if (t) t.textContent = "No hospital accepted " + c.case_code + ". See the nearest government hospital.";
			}
		}
		on($("fallbackReopen"), "click", () => {
			const c = lostCase();
			if (!c) return;
			state.activeCaseCode = c.case_code;
			fallbackAsked[c.case_code] = null;
			offerFallback(c.case_code, {
				status: c.status,
				hospitals_notified: 1
			});
		});
		function renderRecentInto(containerId, limit) {
			const list = $(containerId);
			if (!list) return;
			const all = caseBook.all().slice(0, limit || 50);
			list.textContent = "";
			if (!all.length) {
				const p = doc.createElement("p");
				p.className = "empty-note";
				p.textContent = "Cases you send appear here.";
				list.appendChild(p);
				return;
			}
			all.forEach((entry) => {
				const row = doc.createElement("div");
				row.className = "recent-row";
				const main = doc.createElement("div");
				main.className = "recent-main";
				const title = doc.createElement("span");
				title.className = "recent-title";
				title.textContent = entry.case_label || "Case";
				const meta = doc.createElement("span");
				meta.className = "recent-meta";
				const sex = {
					M: "Male",
					F: "Female",
					O: "Other"
				}[entry.gender] || "Sex not recorded";
				meta.textContent = ageBandLabel(entry.age) + " · " + sex + " · " + describeWhen(entry.created_at);
				main.appendChild(title);
				main.appendChild(meta);
				if (entry.status === "ARRIVED" && (entry.outcome_label || entry.handover_signed)) {
					const out = doc.createElement("span");
					out.className = "recent-outcome";
					out.textContent = [entry.outcome_label ? "ER: " + entry.outcome_label : "", entry.handover_signed ? "Handover signed" : ""].filter(Boolean).join(" · ");
					main.appendChild(out);
				}
				const status = doc.createElement("span");
				status.className = "recent-status tone-" + (STATUS_TONE[entry.status] || "muted");
				status.textContent = STATUS_TEXT[entry.status] || entry.status;
				row.appendChild(main);
				row.appendChild(status);
				list.appendChild(row);
			});
		}
		function renderCaseList() {
			renderRecentInto("caseList", 50);
			if (state.demo) return;
			const weekAgo = Date.now() - 6048e5;
			const due = caseBook.all().filter((c) => c.status === "ARRIVED" && !c.outcome_label && crewTokenFor(c.case_code) && Date.parse(c.arrived_at || c.updated_at || c.created_at || 0) > weekAgo).slice(0, 8);
			if (!due.length) return;
			Promise.all(due.map((c) => refreshClosed(c.case_code))).then((r) => {
				if (r.some(Boolean)) renderRecentInto("caseList", 50);
			});
		}
		function renderSettings() {
			const set = (id, value) => {
				const el = $(id);
				if (el) el.textContent = value;
			};
			set("setMode", state.demo ? "Demo — nothing is sent" : "Live");
			set("setBackend", env.serverBase || (state.demo ? "Not configured" : win.location && win.location.origin || "—"));
			set("setRealtime", env.realtime ? socket && socket.connected ? "Connected" : "Enabled" : "Off");
			set("setModeWhy", capitalise(env.reason) + ".");
			const queued = outbox.count();
			set("setOutboxSummary", queued ? queued + " case" + (queued === 1 ? "" : "s") + " waiting to send." : "Nothing is waiting to send.");
			const openBtn = $("setOutboxBtn");
			if (openBtn) openBtn.disabled = queued === 0;
			set("setCaseCount", String(caseBook.all().length));
		}
		function capitalise(text) {
			const t = String(text || "");
			return t ? t.charAt(0).toUpperCase() + t.slice(1) : "";
		}
		on($("setRecheckBtn"), "click", async () => {
			if (state.demo) {
				toast("This build has no backend configured");
				renderSettings();
				return;
			}
			await loadCaseTypes();
			toast("Connection re-checked");
			renderSettings();
		});
		on($("setOutboxBtn"), "click", () => {
			if (outbox.count()) openOverlay("outboxOverlay");
		});
		on($("setClearCasesBtn"), "click", () => {
			if (caseBook.active()) {
				toast("Finish or close the active case first");
				return;
			}
			if (win.confirm && !win.confirm("Clear the case history stored on this device?")) return;
			caseBook.clear();
			renderHome();
			renderCaseList();
			renderSettings();
			toast("Local case history cleared");
		});
		function resetForNewCase() {
			if (state.mci) {
				state.mci.triage = null;
				try {
					paintIncident();
				} catch (_) {}
			}
			state.selected.caseTypeId = null;
			state.selected.category = null;
			state.selected.gender = "U";
			state.selected.ageBand = "unknown";
			state.touched = {
				age: false,
				gender: false
			};
			state.selected.bloodGroup = null;
			state.selected.consciousness = null;
			state.fastState = {
				face: false,
				arm: false,
				speech: false
			};
			state.needsTouched = false;
			state.images = [];
			state.imageTags = [];
			state.lastClientRequestId = null;
			state.fastEd = {
				armGrade: 1,
				speechGrade: 1,
				eye: 0,
				neglect: 0
			};
			state.cardiac = {
				stemi: "unknown",
				rosc: false,
				chestPain: false
			};
			state.trauma = { criteria: [] };
			state.autoCrit = {};
			state.handover = {
				ago: null,
				treatment: []
			};
			[
				"mechanism",
				"injuries",
				"burnsPct",
				"familyPhone"
			].forEach((id) => {
				const el = $(id);
				if (el) el.value = "";
			});
			$$("#agoChips .chip, #treatChips .chip, #traumaChips .chip").forEach((c) => c.classList.remove("is-on"));
			resetRadioGroup("armGrade", "data-grade", "1");
			resetRadioGroup("speechGrade", "data-grade", "1");
			resetRadioGroup("eyeGrade", "data-grade", "0");
			resetRadioGroup("neglectGrade", "data-grade", "0");
			resetRadioGroup("stemiSeg", "data-yn", "unknown");
			resetRadioGroup("roscSeg", "data-yn", "no");
			resetRadioGroup("cpainSeg", "data-yn", "no");
			["cardiacSection", "traumaSection"].forEach((id) => {
				const el = $(id);
				if (el) el.hidden = true;
			});
			[
				"age",
				"systolicBp",
				"diastolicBp",
				"heartRate",
				"respRate",
				"spo2",
				"glucose",
				"eta",
				"onsetHours",
				"notes"
			].forEach((id) => {
				const el = $(id);
				if (el) el.value = "";
			});
			setAgeBand("unknown", { touched: false });
			const sel = $("caseType");
			if (sel) sel.value = "";
			const count = $("notesCount");
			if (count) count.textContent = "0 / 160";
			$$("#quickCase .chip, #bloodChips .chip, #etaChips .chip, #onsetChips .chip").forEach((c) => c.classList.remove("is-on"));
			resetRadioGroup("genderSeg", "data-value", "U");
			resetRadioGroup("consciousnessGroup", "data-value", null);
			[
				"fastFace",
				"fastArm",
				"fastSpeech"
			].forEach((id) => resetRadioGroup(id, "data-yn", "no"));
			setRadius(15);
			const stroke = $("strokeSection");
			if (stroke) stroke.hidden = true;
			repaintAllVitals();
			renderPhotos();
			paintScreens();
			refreshNeeds();
			markAnswered();
			locate();
			refreshSubmitHint();
		}
		function resetRadioGroup(containerId, attr, value) {
			const container = $(containerId);
			if (!container) return;
			container.querySelectorAll("[" + attr + "]").forEach((x) => {
				const isOn = value !== null && x.getAttribute(attr) === value;
				x.classList.toggle("is-on", isOn);
				if (x.hasAttribute("role")) x.setAttribute("aria-checked", isOn ? "true" : "false");
			});
		}
		let toastTimer = null;
		function toast(message) {
			const el = $("toast");
			if (!el) return;
			el.textContent = message;
			el.hidden = false;
			if (toastTimer) clearTimeout(toastTimer);
			toastTimer = setTimeout(() => {
				el.hidden = true;
			}, 3e3);
		}
		function setNetPill(mode) {
			const pill = $("netPill");
			if (!pill) return;
			pill.className = "pill " + (mode === "live" ? "pill-good" : mode === "demo" ? "pill-caution" : "pill-critical");
			pill.textContent = mode === "live" ? "Live" : mode === "demo" ? "Demo" : "Offline";
		}
		renderCaseTypes();
		renderAgeBands("ageChips");
		renderAgeBands("editAgeChips");
		setAgeBand("unknown", { touched: false });
		markAnswered();
		setRadius(15);
		repaintAllVitals();
		renderPhotos();
		refreshNeeds();
		renderOutbox();
		renderHome();
		if (!state.demo) auth = readAuth(storage);
		paintUnit();
		renderSettings();
		locate();
		refreshSubmitHint();
		showView("home");
		if (!state.demo && auth) startHeartbeat();
		function tickClock() {
			const now = /* @__PURE__ */ new Date();
			const c = $("topClock");
			if (c) c.innerHTML = "<b>" + now.toLocaleTimeString([], {
				hour: "2-digit",
				minute: "2-digit"
			}) + "</b><small>" + now.toLocaleDateString([], {
				weekday: "short",
				day: "numeric",
				month: "short"
			}) + "</small>";
		}
		function renderToday() {
			const now = /* @__PURE__ */ new Date();
			const all = caseBook.all();
			const sent = all.filter((c) => c.created_at && sameLocalDay(c.created_at, now) && c.status !== "QUEUED");
			const delivered = all.filter((c) => c.status === "ARRIVED" && sameLocalDay(c.arrived_at || c.updated_at, now) || c.fallback_reached_at && sameLocalDay(c.fallback_reached_at, now)).sort((a, b) => String(b.arrived_at || b.fallback_reached_at || b.updated_at).localeCompare(String(a.arrived_at || a.fallback_reached_at || a.updated_at)));
			const setT = (id, v) => {
				const el = $(id);
				if (el) el.textContent = v;
			};
			setT("todayDate", now.toLocaleDateString([], {
				weekday: "short",
				day: "numeric",
				month: "short",
				year: "numeric"
			}));
			setT("todayDelivered", String(delivered.length));
			setT("todaySent", String(sent.length));
			const list = $("todayList");
			if (list) list.innerHTML = delivered.map((c) => "<li><time>" + new Date(c.arrived_at || c.fallback_reached_at || c.updated_at).toLocaleTimeString([], {
				hour: "2-digit",
				minute: "2-digit"
			}) + "</time><span><b>" + escapeHtml(c.case_label || "Case") + "</b><small>" + escapeHtml((c.fallback && c.fallback_reached_at ? c.fallback.name : c.accepted_by) || "Hospital") + " · " + escapeHtml(c.case_code) + "</small></span></li>").join("");
			const empty = $("todayEmpty");
			if (empty) empty.hidden = delivered.length > 0;
		}
		tickClock();
		renderToday();
		setInterval(() => {
			tickClock();
			if ((/* @__PURE__ */ new Date()).getSeconds() < 2) renderToday();
		}, 1e3);
		let capData = null;
		function hereForTicker() {
			return state.lastFix || (state.location && state.location.lat != null ? {
				lat: state.location.lat,
				lng: state.location.lng
			} : null);
		}
		async function refreshTicker() {
			if (!$("capTicker") || state.demo || !auth) return;
			const here = hereForTicker();
			if (!here) return;
			try {
				capData = (await fetchNearbyCapacity(fetcher, env.apiRoot, auth.token, here, 20)).hospitals || [];
				paintTicker();
			} catch (_) {}
		}
		function paintTicker() {
			const bar = $("capTicker"), track = $("capTrack");
			if (!bar || !track || !capData) return;
			bar.hidden = state.view === "trip" || state.view === "signin" || !capData.length;
			const items = capData.map((h) => "<span class=\"cap-item tone-" + tickerTone(h) + "\"><i aria-hidden=\"true\"></i>" + escapeHtml(tickerItem(h)) + "</span>").join("");
			track.innerHTML = items + items;
			track.style.setProperty("--cap-secs", Math.max(18, capData.length * 7) + "s");
			const list = $("capList");
			if (list) list.innerHTML = capData.map((h) => "<li class=\"cap-row tone-" + tickerTone(h) + "\"><span><b>" + escapeHtml(h.name) + "</b><small>" + h.distance_km + " km" + (h.minutes_since_update != null && !h.stale ? " · updated " + (h.minutes_since_update < 1 ? "just now" : Math.round(h.minutes_since_update) + " min ago") : " · not reported recently") + "</small></span>" + (h.diversion ? "<em class=\"cap-div\">Diversion</em>" : "<span class=\"cap-nums\"><b>" + (h.resus_beds == null ? "—" : h.resus_beds) + "</b><small>beds</small></span><span class=\"cap-nums\"><b>" + (h.ventilators == null ? "—" : h.ventilators) + "</b><small>vent.</small></span>") + "</li>").join("");
		}
		on($("capTicker"), "click", () => {
			paintTicker();
			openOverlay("capOverlay");
		});
		if (!state.demo && auth) {
			setTimeout(refreshTicker, 2500);
			setInterval(refreshTicker, 2e4);
		}
		win.__GH_refreshTicker = refreshTicker;
		if (!state.demo && auth) {
			on(win, "online", sendHeartbeat);
			const cur = caseBook.current();
			if (cur && (cur.status === "ACCEPTED" || cur.status === "PENDING") && crewTokenFor(cur.case_code)) {
				state.activeCaseCode = cur.case_code;
				startPolling(cur.case_code);
				followCase(cur.case_code);
			}
			if (cur && cur.status === "ACCEPTED") startNav(cur.case_code);
			if (cur && cur.fallback_active && cur.fallback) {
				state.activeCaseCode = cur.case_code;
				startFallbackNav(cur.case_code, cur.fallback, null);
			}
			syncTrip();
		}
		if (state.demo) {
			setNetPill("demo");
			const banner = $("demoBanner");
			if (banner) banner.hidden = false;
		} else {
			setNetPill("live");
			const banner = $("demoBanner");
			if (banner) banner.hidden = true;
			loadCaseTypes();
			flushTimer = setInterval(() => {
				flushOutbox();
			}, 2e4);
			on(win, "online", () => {
				setNetPill("live");
				flushOutbox();
			});
			on(win, "offline", () => setNetPill("offline"));
		}
		win.__GH = {
			state: () => ({
				demo: state.demo,
				location: Object.assign({}, state.location),
				selected: Object.assign({}, state.selected),
				touched: Object.assign({}, state.touched),
				fastState: Object.assign({}, state.fastState),
				needs: Object.assign({}, state.needs),
				images: state.images.slice(),
				activeCaseCode: state.activeCaseCode
			}),
			buildPayload,
			getBandFor,
			isOutOfRange,
			submitLoop,
			addImage,
			useTypedCoordinates,
			hasUsableLocation,
			updateStatusChip,
			setAgeBand,
			openOverlay,
			closeOverlay,
			renderSettings,
			stopPolling,
			locate,
			flushOutbox,
			showView,
			env
		};
	}
	function safeStorage(win) {
		const memory = {};
		let real = null;
		try {
			real = win.localStorage;
			real.getItem("__gh_probe__");
		} catch (_) {
			real = null;
		}
		return {
			getItem(k) {
				try {
					return real ? real.getItem(k) : k in memory ? memory[k] : null;
				} catch (_) {
					return k in memory ? memory[k] : null;
				}
			},
			setItem(k, v) {
				memory[k] = String(v);
				try {
					if (real) real.setItem(k, v);
				} catch (_) {}
			},
			removeItem(k) {
				delete memory[k];
				try {
					if (real) real.removeItem(k);
				} catch (_) {}
			}
		};
	}
})();
if (typeof module === "object" && module && module.exports) module.exports = typeof window !== "undefined" && window.GH || globalThis.GH;
