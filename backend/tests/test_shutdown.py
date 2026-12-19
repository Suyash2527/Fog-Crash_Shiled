from fcs import shutdown
from tests.fakes import Recorder


def make(apps_pages, s3_pages):
    pages = iter(apps_pages)
    objs = iter(s3_pages)
    return {
        "amplify": Recorder(list_apps=lambda **kw: next(pages)),
        "s3": Recorder(list_objects_v2=lambda **kw: next(objs)),
        "kinesis": Recorder(),
        "cloudformation": Recorder(),
    }


def test_finds_only_fcs_web_apps_across_pages():
    c = make([{"apps": [{"appId": "a1", "name": "fcs-web"}, {"appId": "x", "name": "other"}], "nextToken": "t"},
              {"apps": [{"appId": "a2", "name": "fcs-web"}]}], [])
    assert shutdown.find_amplify_apps(c["amplify"]) == ["a1", "a2"]
    assert c["amplify"].calls[1] == ("list_apps", {"nextToken": "t"})


def test_empties_bucket_across_pages():
    c = make([], [{"Contents": [{"Key": "a"}, {"Key": "b"}], "IsTruncated": True, "NextContinuationToken": "n"},
                  {"Contents": [{"Key": "c"}], "IsTruncated": False}])
    assert shutdown.empty_bucket(c["s3"], "bkt") == 3
    deletes = [kw for name, kw in c["s3"].calls if name == "delete_objects"]
    assert [len(d["Delete"]["Objects"]) for d in deletes] == [2, 1]


def test_empty_bucket_with_nothing_in_it():
    c = make([], [{"KeyCount": 0, "IsTruncated": False}])
    assert shutdown.empty_bucket(c["s3"], "bkt") == 0
    assert all(name != "delete_objects" for name, _ in c["s3"].calls)


def test_run_deletes_app_then_bucket_contents_then_stack():
    c = make([{"apps": [{"appId": "a1", "name": "fcs-web"}]}], [{"Contents": [{"Key": "k"}], "IsTruncated": False}])
    report = shutdown.run(c, stack="fog-crash-shield", bucket="bkt")
    assert ("delete_app", {"appId": "a1"}) in c["amplify"].calls
    assert [kw["StreamName"] for _, kw in c["kinesis"].calls] == ["fcs-cars", "fcs-hazards"]
    assert c["cloudformation"].calls == [("delete_stack", {"StackName": "fog-crash-shield"})]
    assert report == {"stack": "fog-crash-shield", "dry_run": False, "amplify_apps": ["a1"],
                      "streams_deleted": ["fcs-cars", "fcs-hazards"],
                      "objects_deleted": 1, "stack_delete_started": True}


def test_dry_run_deletes_nothing():
    c = make([{"apps": [{"appId": "a1", "name": "fcs-web"}]}], [])
    report = shutdown.run(c, stack="s", bucket="b", dry_run=True)
    assert report["amplify_apps"] == ["a1"]
    assert all(n != "delete_app" for n, _ in c["amplify"].calls)
    assert c["cloudformation"].calls == [] and c["s3"].calls == [] and c["kinesis"].calls == []


class ResourceNotFoundException(Exception):
    pass


def test_stream_already_gone_is_not_an_error():
    k = Recorder(delete_stream=ResourceNotFoundException("Stream fcs-cars not found"))
    assert shutdown.delete_streams(k) == []
    assert len(k.calls) == 2


def test_other_stream_errors_raise():
    import pytest

    k = Recorder(delete_stream=RuntimeError("AccessDenied"))
    with pytest.raises(RuntimeError):
        shutdown.delete_streams(k)
