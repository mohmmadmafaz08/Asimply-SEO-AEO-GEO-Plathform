import { type DefaultTreeAdapterMap, type DefaultTreeAdapterTypes, defaultTreeAdapter, type TreeAdapter } from 'parse5';

// The parse5 default tree adapter with two additions, both applied while the parser builds the tree:
//  - a node budget: tree construction can create far more nodes than the input has characters
//    (formatting elements are re-created at every block: 57 KB of crafted HTML exhausted a 2 GB
//    heap), so every created node is counted and the parse is abandoned past the budget;
//  - merged-attribute tracking: attributes that HTML error recovery copies from a stray <html> or
//    <body> start tag are recorded, so they can be told apart from the element's own attributes.

type Element = DefaultTreeAdapterTypes.Element;

export class ParseBudgetExceeded extends Error {}

const mergedAttributes = new WeakMap<Element, Set<string>>();

function attr(element: Element, name: string): string | null {
  const found = element.attrs.find((attribute) => attribute.name === name);
  return found ? found.value : null;
}

/** Attributes written in the element's own start tag (not merged in by error recovery). */
export function ownAttr(element: Element, name: string): string | null {
  return mergedAttributes.get(element)?.has(name) ? null : attr(element, name);
}

/** The default tree adapter, counting created nodes (throws past `limit`) and recording merged attributes. */
export function budgetedTreeAdapter(limit: number): TreeAdapter<DefaultTreeAdapterMap> {
  let created = 0;
  const count = () => {
    created += 1;
    if (created > limit) throw new ParseBudgetExceeded();
  };
  return {
    ...defaultTreeAdapter,
    createElement(tagName, namespaceURI, attrs) {
      count();
      return defaultTreeAdapter.createElement(tagName, namespaceURI, attrs);
    },
    createCommentNode(data) {
      count();
      return defaultTreeAdapter.createCommentNode(data);
    },
    insertText(parentNode, text) {
      // Adjacent text is appended to the last text node; only a new node counts.
      if (parentNode.childNodes.at(-1)?.nodeName !== '#text') count();
      defaultTreeAdapter.insertText(parentNode, text);
    },
    insertTextBefore(parentNode, text, referenceNode) {
      count();
      defaultTreeAdapter.insertTextBefore(parentNode, text, referenceNode);
    },
    adoptAttributes(recipient, attrs) {
      const own = new Set(recipient.attrs.map((attribute) => attribute.name));
      const merged = mergedAttributes.get(recipient) ?? new Set<string>();
      for (const attribute of attrs) if (!own.has(attribute.name)) merged.add(attribute.name);
      mergedAttributes.set(recipient, merged);
      defaultTreeAdapter.adoptAttributes(recipient, attrs);
    },
  };
}
