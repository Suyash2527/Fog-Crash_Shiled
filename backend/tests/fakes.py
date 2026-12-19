"""Tiny in-memory stand-ins for the boto3 clients the Lambdas use."""
import base64
from decimal import Decimal


class FakeTable:
    def __init__(self, items=None):
        self.items = {(i["pk"], i["sk"]): i for i in (items or [])}

    def get_item(self, Key):
        item = self.items.get((Key["pk"], Key["sk"]))
        return {"Item": item} if item else {}

    def put_item(self, Item):
        self.items[(Item["pk"], Item["sk"])] = Item

    def delete_item(self, Key):
        self.items.pop((Key["pk"], Key["sk"]), None)

    def query(self, KeyConditionExpression):
        pk = KeyConditionExpression.get_expression()["values"][1]
        return {"Items": [i for (p, _), i in self.items.items() if p == pk]}

    def batch_writer(self):
        table = self

        class BW:
            def __enter__(self):
                return self

            def __exit__(self, *a):
                return False

            def put_item(self, Item):
                table.put_item(Item)

        return BW()


class Recorder:
    """Records every call: fake.method(**kw) -> appends (method, kw), returns responses[method]."""

    def __init__(self, **responses):
        self.calls = []
        self.responses = responses

    def __getattr__(self, name):
        def fn(*args, **kw):
            if args:
                kw = {"_args": args, **kw}
            self.calls.append((name, kw))
            r = self.responses.get(name, {})
            if isinstance(r, Exception):
                raise r
            return r(**kw) if callable(r) else r

        return fn


def kinesis_records(objs):
    return [{"kinesis": {"data": base64.b64encode(o.to_json().encode()).decode()}} for o in objs]


def dec(x):
    return Decimal(str(x))
